import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { CANONICAL_ALLERGENS, type Allergen } from "@twiggy/shared";
import type { HealthResponse } from "@twiggy/contracts";
import { api, apiUrl, maskToken, readToken, streamChat, streamOrderEvents, writeToken } from "./api";
import { EvaluationPage } from "./EvaluationPage";
import { CartPanel, cartItemCount, money } from "./components/CartPanel";
import { PreviewCard } from "./components/OrderPreview";
import { CartDrawer } from "./components/CartDrawer";
import { AuthPage } from "./components/AuthPage";
import { VoiceInput } from "./components/VoiceInput";
import { appendTranscript } from "./voice";
import type { AuthSubmission } from "./auth-form";
import { GenieDishCards, InlineTrace, QuickReplies } from "./components/GenieTurn";
import { DiscoverRecovery, MemoryVault, OrderCard, budgetRecovery, reorderPlan } from "./components/ConsumerPages";
import { cardAddBlock, cardSwitchBlock, previewMatchesCart, restoreTurnTraces } from "./chat-presentation";
import { visibleOrderingRecommendations } from "./recommendations";
import type {
  Cart,
  ChatMessage,
  ConversationSummary,
  LlmStatus,
  OrderView,
  Page,
  PreferenceMemory,
  Preview,
  Profile,
  Recommendation,
  SafetyReceipt,
  ToolTrace,
} from "./types";

const FOOD_CATEGORIES = [
  ["Dosa", "dosa"], ["Paneer", "paneer"], ["Chinese", "noodles"],
  ["Biryani", "biryani"], ["Chaat", "chaat"], ["Desserts", "dessert"],
] as const;

function foodCategory(name: string) {
  if (/dosa|uttapam/i.test(name)) return "dosa";
  if (/paneer/i.test(name)) return "paneer";
  if (/noodle|chow mein|hakka/i.test(name)) return "noodles";
  if (/biryani/i.test(name)) return "biryani";
  if (/chaat|puri|bhel/i.test(name)) return "chaat";
  if (/rasmalai/i.test(name)) return "dessert";
  return null;
}

function Brand() {
  return <div className="brand"><span className="brand-mark" aria-hidden="true">✦</span><span>Twiggy<span className="brand-accent"> Genie</span></span></div>;
}

const NAV_ICONS: Record<Page, string> = { chat: "✦", discover: "⌕", orders: "▤", profile: "◉", connect: "↗", evaluation: "▥" };

const STARTERS = [
  "Kuch teekha aur chatpata under ₹300.",
  "Find me a Jain lunch.",
  "Light comforting dinner ₹500 ke andar.",
  "Mera usual kya hai?",
  "Find a dessert under ₹150.",
];

const ALLERGEN_LABELS: Record<Allergen, string> = {
  peanut: "Peanuts", tree_nut: "Tree nuts", dairy: "Dairy", gluten: "Gluten",
  soy: "Soy", egg: "Eggs", shellfish: "Shellfish",
};
const DIET_OPTIONS = [
  ["veg", "Vegetarian"], ["jain", "Jain"], ["eggetarian", "Eggetarian"], ["nonveg", "All dietary types"],
] as const;
const dietLabel = (diet?: string | null) => DIET_OPTIONS.find(([id]) => id === diet)?.[1] ?? "Saved diet";
const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];

const CONNECT_TOOLS = [
  {
    name: "search_restaurants",
    description: "Search real restaurants and eligible dishes. Saved diet and allergen rules cannot be weakened. Ordering search defaults to open restaurants. Closed restaurants are not ordering choices.",
    inputs: "optional query, city, cuisine, diet, exclude_allergens, max_price, budget, min_rating, max_eta_minutes, spice range, quantity, is_open, limit, offset",
  },
  {
    name: "get_menu",
    description: "Return a restaurant menu filtered by the authenticated profile. Descriptions are omitted.",
    inputs: "restaurant_id, optional query, exclude_allergens, max_price, spice range, max_eta_minutes, limit, offset",
  },
  {
    name: "add_to_cart",
    description: "Add a catalogue dish using server prices and Genie Guard rules.",
    inputs: "dish_id, optional quantity",
  },
  {
    name: "view_cart",
    description: "Return the authenticated user's current cart, totals, and budget status.",
    inputs: "none",
  },
  {
    name: "preview_order",
    description: "Validate the cart and issue a short-lived confirmation ID. This never places an order.",
    inputs: "none",
  },
  {
    name: "place_order",
    description: "Place an order only with a valid unused confirmation ID. Totals above ₹2,000 need a second confirmation.",
    inputs: "confirmation_id",
  },
  {
    name: "track_order",
    description: "Track a simulated order owned by the authenticated user.",
    inputs: "order_id",
  },
  {
    name: "cancel_order",
    description: "Cancel a simulated order only while it is PLACED or ACCEPTED.",
    inputs: "order_id, optional reason",
  },
];

function rupees(value: number | null | undefined) {
  if (value === null || value === undefined) return "—";
  return `₹${value}`;
}

export function App() {
  const [page, setPage] = useState<Page>("chat");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [llm, setLlm] = useState<LlmStatus | null>(null);
  const [token, setToken] = useState(readToken());
  const [profile, setProfile] = useState<Profile | null>(null);
  const [cart, setCart] = useState<Cart | null>(null);
  const [receipt, setReceipt] = useState<SafetyReceipt | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [pendingConfirmation, setPendingConfirmation] = useState<string | null>(null);
  const [highValueStage, setHighValueStage] = useState(false);
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [voiceEpoch, setVoiceEpoch] = useState(0);
  const [tools, setTools] = useState<ToolTrace[]>([]);
  const [interruptedTrace, setInterruptedTrace] = useState<ToolTrace[]>([]);
  const traceHistory = useRef(new Map<string, ChatMessage[]>());
  const [discoverResults, setDiscoverResults] = useState<Recommendation[]>([]);
  const [discoverNote, setDiscoverNote] = useState<string | null>(null);
  const [discoverQuery, setDiscoverQuery] = useState("");
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discoverSearched, setDiscoverSearched] = useState(false);
  const [discoverSubmitted, setDiscoverSubmitted] = useState("");
  const [discoverFailed, setDiscoverFailed] = useState(false);
  const [discoverSort, setDiscoverSort] = useState("recommended");
  const sortedDiscover = useMemo(() => {
    const rows = [...discoverResults];
    if (discoverSort === "price") rows.sort((a, b) => a.price - b.price);
    if (discoverSort === "eta") rows.sort((a, b) => a.delivery_eta_minutes - b.delivery_eta_minutes);
    if (discoverSort === "rating") rows.sort((a, b) => b.rating - a.rating);
    return rows;
  }, [discoverResults, discoverSort]);
  const [busy, setBusy] = useState(false);
  const operation = useRef(false);
  const cartVersion = useRef<number | null>(null);
  const [chatPhase, setChatPhase] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const chatEnd = useRef<HTMLDivElement>(null);
  const previewAnchor = useRef<HTMLDivElement>(null);

  function beginOperation() {
    if (operation.current) return false;
    operation.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    return true;
  }

  function endOperation() {
    operation.current = false;
    setBusy(false);
  }

  function friendlyError(caught: unknown, fallback: string) {
    if (caught instanceof TypeError && /fetch|load failed|network|connection/i.test(caught.message)) {
      return "The connection to Twiggy Genie was lost. The free server may be waking up. Check your cart and orders before repeating an action.";
    }
    return caught instanceof Error ? caught.message : fallback;
  }

  function clearPreview() {
    setPreview(null);
    setPendingConfirmation(null);
    setHighValueStage(false);
  }
  const [error, setError] = useState<string | null>(null);
  const [providerError, setProviderError] = useState<string | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [cartCollapsed, setCartCollapsed] = useState(false);
  const shoppingPage = page === "chat" || page === "discover";
  const showCartSidebar = shoppingPage && !cartCollapsed;
  function openCart() {
    if (shoppingPage && window.matchMedia("(min-width: 1024px)").matches) {
      setCartCollapsed(false);
    } else {
      setCartOpen(true);
    }
  }
  const [publicEvaluation, setPublicEvaluation] = useState(false);
  const [trackingMode, setTrackingMode] = useState<"sse" | "polling" | null>(null);
  const [memory, setMemory] = useState<PreferenceMemory | null>(null);

  const signedIn = Boolean(token && profile);

  async function refreshWorkspace(expectedPreview: Preview | undefined = undefined, chatOnly = false, orderPlaced = false) {
    const session = readToken();
    if (!session) return;
    const options: RequestInit = chatOnly ? { signal: AbortSignal.timeout(15_000) } : {};
    const [nextProfile, nextCart, nextReceipt, nextOrders, nextConversations, nextMemory] = await Promise.allSettled([
      chatOnly ? Promise.resolve(profile!) : api<Profile>("/api/profile", {}, session),
      api<Cart>("/api/cart", options, session),
      api<SafetyReceipt>("/api/orders/safety-receipt", options, session),
      chatOnly && !orderPlaced ? Promise.resolve({ orders }) : api<{ orders: OrderView[] }>("/api/orders", options, session),
      api<{ conversations: ConversationSummary[] }>("/api/conversations", options, session),
      chatOnly ? Promise.resolve(memory) : api<PreferenceMemory>("/api/preferences/memory", {}, session),
    ]);
    if (readToken() !== session) return;
    if (!chatOnly && nextProfile.status === "fulfilled") setProfile(nextProfile.value);
    if (nextCart.status === "fulfilled") {
      if (expectedPreview ? !previewMatchesCart(expectedPreview, nextCart.value)
        : cartVersion.current !== null && cartVersion.current !== nextCart.value.version) {
        clearPreview();
        if (expectedPreview) setNotice("The cart changed while the preview was loading. Review the cart and preview again.");
      }
      cartVersion.current = nextCart.value.version;
      setCart(nextCart.value);
    } else {
      setCart(null);
      clearPreview();
    }
    setReceipt(nextReceipt.status === "fulfilled" && nextCart.status === "fulfilled" ? nextReceipt.value : null);
    if ((!chatOnly || orderPlaced) && nextOrders.status === "fulfilled") setOrders(nextOrders.value.orders);
    if (nextConversations.status === "fulfilled") setConversations(nextConversations.value.conversations);
    if (!chatOnly) setMemory(nextMemory.status === "fulfilled" ? nextMemory.value : null);
    if (nextProfile.status === "rejected") throw nextProfile.reason;
    if ([nextCart, nextReceipt, nextOrders, nextConversations, nextMemory].some((result) => result.status === "rejected")) {
      setNotice("Some workspace details could not refresh. Use Refresh workspace to check the latest state.");
    }
  }

  const filterKey = JSON.stringify([profile?.diet, profile?.allergens, profile?.city, profile?.address, profile?.budget, cart?.request_diet, cart?.request_budget, cart?.request_exclude_allergens]);
  const previousFilterKey = useRef(filterKey);
  useEffect(() => {
    if (previousFilterKey.current === filterKey) return;
    previousFilterKey.current = filterKey;
    setDiscoverResults([]);
    setDiscoverNote(null);
    setDiscoverSearched(false);
    setDiscoverFailed(false);
  }, [filterKey]);

  useEffect(() => {
    void fetch(apiUrl("/api/health"))
      .then(async (response) => (await response.json()) as HealthResponse)
      .then(setHealth)
      .catch(() => setHealth(null));
    void fetch(apiUrl("/api/genie/status"))
      .then(async (response) => (await response.json()) as { llm?: LlmStatus })
      .then((body) => setLlm(body.llm ?? null))
      .catch(() => setLlm(null));
  }, []);

  useEffect(() => {
    if (!token) return;
    const saved = sessionStorage.getItem("twiggy.active-conversation");
    void refreshWorkspace().then(() => {
      if (saved && readToken() === token && sessionStorage.getItem("twiggy.active-conversation") === saved) {
        void openConversation(saved);
      }
    }).catch((caught: unknown) => {
      setError(friendlyError(caught, "Could not load your workspace."));
    });
  }, [token]);

  useEffect(() => {
    if (page === "chat" && (messages.length || chatPhase)) {
      chatEnd.current?.scrollIntoView({ block: "end", behavior: "auto" });
    }
  }, [messages.length, chatPhase, page]);

  useEffect(() => {
    if (preview && !busy) previewAnchor.current?.scrollIntoView({ block: "nearest", behavior: "auto" });
  }, [preview, busy]);

  useEffect(() => {
    if (!activeOrderId || !token) {
      setTrackingMode(null);
      return;
    }

    setTrackingMode(null);
    const applyOrder = (order: OrderView) => {
      if (cancelled || readToken() !== token || order.order_id !== activeOrderId) return;
      setOrders((current) => current.some((item) => item.order_id === order.order_id)
        ? current.map((item) => item.order_id === order.order_id ? order : item) : [order, ...current]);
    };

    let cancelled = false;
    let pollTimer: number | undefined;
    let retryTimer: number | undefined;
    let retries = 0;
    let polling = false;
    const controller = new AbortController();

    const startPolling = () => {
      if (cancelled || pollTimer !== undefined) return;
      setTrackingMode("polling");
      pollTimer = window.setInterval(() => {
        if (polling || cancelled) return;
        polling = true;
        void api<OrderView>(`/api/orders/${activeOrderId}`, { signal: controller.signal })
          .then(applyOrder)
          .catch(() => undefined)
          .finally(() => { polling = false; });
      }, 3000);
    };

    const connect = () => {
      if (cancelled) return;
      void streamOrderEvents(
        activeOrderId,
        (event) => {
          const order = event.order as OrderView | undefined;
          if (!cancelled && order?.order_id === activeOrderId) {
            applyOrder(order);
            setTrackingMode("sse");
          }
        },
        controller.signal,
      )
        .then(() => {
          if (cancelled) return;
          setTrackingMode(null);
          if (retries < 2) {
            retries += 1;
            retryTimer = window.setTimeout(connect, 1000);
            return;
          }
          startPolling();
        })
        .catch(() => {
          if (cancelled || controller.signal.aborted) return;
          setTrackingMode(null);
          if (retries < 2) {
            retries += 1;
            retryTimer = window.setTimeout(connect, 1000);
            return;
          }
          startPolling();
        });
    };

    connect();
    return () => {
      cancelled = true;
      controller.abort();
      if (pollTimer !== undefined) window.clearInterval(pollTimer);
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
    };
  }, [activeOrderId, token]);

  async function handleAuth(submission: AuthSubmission) {
    if (!beginOperation()) return;
    try {
      const result = await api<{ token: string }>(
        submission.mode === "signup" ? "/api/auth/signup" : "/api/auth/login",
        { method: "POST", body: JSON.stringify(submission.payload) },
        "",
      );
      writeToken(result.token);
      setToken(result.token);
    } catch (caught) {
      setError(friendlyError(caught, "Authentication failed."));
    } finally {
      endOperation();
    }
  }

  async function createEvalSession() {
    if (!beginOperation()) return;
    try {
      const result = await api<{ token: string }>(
        "/api/eval/token",
        {
          method: "POST",
          body: JSON.stringify({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 }),
        },
        "",
      );
      writeToken(result.token);
      setToken(result.token);
    } catch (caught) {
      setError(friendlyError(caught, "Could not create an evaluation session."));
    } finally {
      endOperation();
    }
  }

  async function logout() {
    if (!beginOperation()) return;
    try {
      await api("/api/auth/logout", { method: "POST" });
    } catch {
      // Local session is cleared even if the server token is already gone.
    }
    writeToken("");
    sessionStorage.removeItem("twiggy.active-conversation");
    setToken("");
    traceHistory.current.clear();
    setProfile(null);
    setMemory(null);
    setCart(null);
    setPreview(null);
    setMessages([]);
    setConversationId(null);
    setOrders([]);
    setConversations([]);
    setReceipt(null);
    setTools([]);
    setInterruptedTrace([]);
    setDiscoverResults([]);
    setDiscoverQuery("");
    setDiscoverSubmitted("");
    setDiscoverSearched(false);
    setDiscoverFailed(false);
    setDiscoverNote(null);
    setActiveOrderId(null);
    cartVersion.current = null;
    clearPreview();
    endOperation();
  }

  async function sendChat(message: string, approve = false) {
    if (!token) {
      setError("Sign in before chatting with Genie.");
      return;
    }
    if (!message.trim() || !beginOperation()) return;
    setProviderError(null);
    setDraft("");
    setChatPhase("Connecting to Genie…");
    setTools([]);
    setInterruptedTrace([]);
    const turnTools: ToolTrace[] = [];
    const userMessage: ChatMessage = { role: "user", content: message };
    setMessages((current) => [...current, userMessage]);
    let receivedPreview: Preview | undefined;
    let finished = false;
    let orderPlaced = false;
    let currentConversation = conversationId;
    let finalRecommendations: Recommendation[] = [];
    let assistant = "";
    let chatFailed = false;
    try {
      await streamChat({ message, conversation_id: conversationId ?? undefined, approve }, (event) => {
        if (typeof event.conversation_id === "string") {
          currentConversation = event.conversation_id;
          sessionStorage.setItem("twiggy.active-conversation", event.conversation_id);
          setConversationId(event.conversation_id);
        }
        if (event.type === "conversation") setChatPhase("Understanding your request…");
        if (event.type === "token" && typeof event.text === "string") {
          assistant += event.text;
          setChatPhase("Preparing your reply…");
        }
        if (event.type === "tool" && typeof event.name === "string") {
          const labels: Record<string, string> = {
            catalogue_search: "Searching the verified catalogue…", search_restaurants: "Searching available dishes…", get_menu: "Checking the menu…",
            add_to_cart: "Updating your cart…", preview_order: "Checking your order…",
            view_cart: "Checking your cart…", place_order: "Confirming your simulated order…",
          };
          if (event.status === "started") setChatPhase(labels[event.name] ?? "Checking your request…");
          turnTools.push({
            name: event.name as string, status: String(event.status ?? ""),
            duration_ms: typeof event.duration_ms === "number" ? event.duration_ms : undefined,
            summary: String(event.summary ?? ""),
            input_summary: typeof event.input_summary === "string" ? event.input_summary : undefined,
            result_summary: typeof event.result_summary === "string" ? event.result_summary : undefined,
            error: typeof event.error === "string" ? event.error : undefined,
          });
          setTools([...turnTools]);
          if (event.status === "succeeded" && !["preview_order", "view_cart", "search_restaurants", "get_menu", "catalogue_search"].includes(event.name)) {
            clearPreview();
            receivedPreview = undefined;
          }
        }
        if (event.type === "preview" && event.preview && typeof event.preview === "object") {
          receivedPreview = event.preview as Preview;
          setPreview(receivedPreview);
          setPendingConfirmation(null);
          setHighValueStage(false);
        }
        if (event.type === "recommendations" && Array.isArray(event.recommendations)) {
          finalRecommendations = event.recommendations as Recommendation[];
        }
        if (event.type === "error") {
          chatFailed = true;
          const messageText = String(event.message ?? event.error ?? "Chat failed.");
          setProviderError(messageText);
          clearPreview();
          receivedPreview = undefined;
        }
        if (event.type === "done") {
          finished = true;
          const finalText = typeof event.message === "string" && event.message ? event.message : assistant;
          const recommendations = Array.isArray(event.recommendations)
            ? event.recommendations as Recommendation[] : finalRecommendations;
          if (finalText) {
            const reply: ChatMessage = { role: "assistant", content: finalText, recommendations, trace: [...turnTools] };
            setMessages((current) => [...current, reply]);
            if (currentConversation) {
              traceHistory.current.set(currentConversation, [...messages, userMessage, reply]);
              // Keep evidence in memory only; the API does not retain tool summaries.
              if (traceHistory.current.size > 30) traceHistory.current.delete(traceHistory.current.keys().next().value!);
            }
            setTools([]);
            if (!chatFailed || finalText.includes("searched the catalogue directly") || finalText.includes("checked the eligible catalogue directly")) setProviderError(null);
            else if (!approve) setDraft(message);
          }
          if (!["AWAITING_CONFIRMATION", "AWAITING_HIGH_VALUE_CONFIRMATION"].includes(String(event.status))) {
            clearPreview();
            receivedPreview = undefined;
          } else if (event.status === "AWAITING_HIGH_VALUE_CONFIRMATION") setHighValueStage(true);
          if (event.status === "ORDER_PLACED") { orderPlaced = true; setPage("orders"); }
        }
      });
    } catch (caught) {
      clearPreview();
      receivedPreview = undefined;
      setError(friendlyError(caught, "Genie could not finish. Check your cart before trying again."));
      if (!finished) setInterruptedTrace([...turnTools]);
      if (!approve) setDraft(message);
      // Try one read-only recovery. Never automatically repeat a chat POST.
      if (!finished && currentConversation) {
        try {
          const recovered = await api<{ messages: Array<{ role: string; content: string; recommendations?: Recommendation[] }> }>(
            `/api/conversations/${currentConversation}`, { signal: AbortSignal.timeout(10_000) });
          if (recovered.messages.at(-1)?.role === "assistant" && recovered.messages.at(-2)?.content === message) {
            const rows = recovered.messages.filter((row) => row.role === "user" || row.role === "assistant")
              .map((row) => ({ role: row.role as "user" | "assistant", content: row.content, recommendations: row.recommendations }));
            setMessages(restoreTurnTraces(rows, traceHistory.current.get(currentConversation)));
            setError(null);
            setProviderError(null);
            setDraft("");
            setNotice("Recovered the saved reply. Check your cart and generate a fresh preview before any confirmation.");
          }
        } catch { /* Keep the original error; the user can reopen the conversation. */ }
      }
      // A failed response is not proof that the POST had no effect.
      // Do not automatically resubmit or reuse a confirmation.
    } finally {
      setChatPhase("Refreshing your cart…");
      try {
        await refreshWorkspace(finished && !chatFailed ? receivedPreview : undefined, true, orderPlaced || !finished || chatFailed);
      } catch (caught) {
        setNotice(friendlyError(caught, "Could not refresh the workspace."));
      }
      setChatPhase(null);
      setTools([]);
      endOperation();
    }
  }

  async function addDish(dishId: string) {
    if (!beginOperation()) return;
    try {
      await api("/api/cart/items", { method: "POST", body: JSON.stringify({ dish_id: dishId, quantity: 1 }) });
      clearPreview();
      setNotice("Added to your cart.");
      await refreshWorkspace();
    } catch (caught) {
      clearPreview();
      setError(friendlyError(caught, "Could not add that dish."));
      await refreshWorkspace().catch(() => undefined);
    } finally {
      endOperation();
    }
  }

  async function switchRestaurant(item: Recommendation) {
    if (!cart || cardSwitchBlock(item, cart, profile) || operation.current) return;
    const existing = cart.items[0];
    if (!existing || !window.confirm(
      `Switch to ${item.restaurant_name}? This replaces ${existing.quantity} × ${existing.name} (${rupees(cart.total)}) with 1 × ${item.name} (shown at ${rupees(item.price)}). Current price and restrictions will be checked. No order will be placed.`
    )) return;
    if (!beginOperation()) return;
    try {
      await api(`/api/cart/items/${existing.id}/replace`, { method: "POST", body: JSON.stringify({
        dish_id: item.dish_id, quantity: 1, expected_cart_version: cart.version,
      }) });
      clearPreview();
      setNotice("Cart switched. Review your cart before previewing.");
      await refreshWorkspace();
    } catch (caught) {
      clearPreview();
      setError(friendlyError(caught, "Could not switch your cart. Review it before trying again."));
      await refreshWorkspace().catch(() => undefined);
    } finally {
      endOperation();
    }
  }

  async function updateQuantity(itemId: string, quantity: number) {
    if (!beginOperation()) return;
    try {
      if (quantity < 1) {
        await api(`/api/cart/items/${itemId}`, { method: "DELETE" });
      } else {
        await api(`/api/cart/items/${itemId}`, { method: "PATCH", body: JSON.stringify({ quantity }) });
      }
      clearPreview();
      await refreshWorkspace();
    } catch (caught) {
      clearPreview();
      setError(friendlyError(caught, "Could not update the cart."));
      await refreshWorkspace().catch(() => undefined);
    } finally {
      endOperation();
    }
  }

  async function previewCart() {
    if (!beginOperation()) return;
    try {
      const next = await api<Preview>("/api/orders/preview", { method: "POST", body: "{}" });
      setPreview(next);
      setPendingConfirmation(next.confirmation_id ?? null);
      setHighValueStage(false);
      if (next.safety_receipt) setReceipt(next.safety_receipt);
      await refreshWorkspace(next);
    } catch (caught) {
      setPreview(null);
      setPendingConfirmation(null);
      setError(friendlyError(caught, "Preview failed."));
      await refreshWorkspace().catch(() => undefined);
    } finally {
      endOperation();
    }
  }

  function dismissPreview(edit = false) {
    if (operation.current) return;
    const conversationPreview = Boolean(conversationId && preview && !pendingConfirmation);
    clearPreview();
    if (edit) openCart();
    if (conversationPreview) void sendChat("Cancel the order preview.");
  }

  async function confirmPreview() {
    if (operation.current) return;
    if (!preview || !previewMatchesCart(preview, cart)) {
      clearPreview();
      setError("Your cart no longer matches this preview. Preview it again before confirming.");
      return;
    }
    if (conversationId && preview && !pendingConfirmation) {
      await sendChat(highValueStage ? "Confirm order." : "Yes, place the order.", true);
      return;
    }
    if (!pendingConfirmation) {
      setError("Preview the cart before confirming.");
      return;
    }
    if (!beginOperation()) return;
    try {
      const placed = await api<OrderView>("/api/orders", {
        method: "POST",
        body: JSON.stringify({ confirmation_id: pendingConfirmation }),
      });
      setActiveOrderId(placed.order_id);
      setPreview(null);
      setPendingConfirmation(null);
      setHighValueStage(false);
      setPage("orders");
      await refreshWorkspace();
    } catch (caught) {
      const failed = caught as Error & { code?: string; details?: Record<string, unknown> };
      if (failed.code === "HIGH_VALUE_RECONFIRMATION_REQUIRED") {
        setHighValueStage(true);
        setPendingConfirmation(String(failed.details?.confirmation_id ?? ""));
        setPreview((current) =>
          current
            ? {
                ...current,
                requires_additional_confirmation: true,
                high_value_warning: failed.message,
                total: Number(failed.details?.total ?? current.total),
              }
            : current,
        );
      } else {
        setError(friendlyError(failed, "Could not confirm the order."));
        clearPreview();
        await refreshWorkspace().catch(() => undefined);
      }
    } finally {
      endOperation();
    }
  }

  async function runDiscover(query: string) {
    if (!beginOperation()) return;
    setDiscoverLoading(true);
    setDiscoverSearched(true);
    setDiscoverFailed(false);
    setDiscoverSubmitted(query.trim());
    setDiscoverQuery(query);
    setDiscoverResults([]);
    setDiscoverNote(null);
    try {
      const result = await api<{
        recommendations: Recommendation[];
        no_match_message: string | null;
        exact_match: boolean;
      }>("/api/smart-basket", {
        method: "POST",
        body: JSON.stringify({ ...(query.trim() ? { query: query.trim() } : {}), limit: 10 }),
      });
      // Alternatives are not search results. Browsing other dishes requires a new, explicit search.
      setDiscoverResults(result.exact_match ? result.recommendations : []);
      setDiscoverNote(result.exact_match ? null : result.no_match_message);
    } catch (caught) {
      setDiscoverFailed(true);
      setError(friendlyError(caught, "Discover failed."));
    } finally {
      setDiscoverLoading(false);
      endOperation();
    }
  }

  async function openConversation(id: string) {
    if (!beginOperation()) return;
    try {
      const result = await api<{ messages: Array<{ role: string; content: string; recommendations?: Recommendation[] }> }>(`/api/conversations/${id}`);
      const title = result.messages.find((message) => message.role === "user")?.content.trim().replace(/\s+/g, " ").slice(0, 100);
      if (title) setConversations((current) => current.map((item) => item.id === id ? { ...item, title } : item));
      setConversationId(id);
      sessionStorage.setItem("twiggy.active-conversation", id);
      const rows = result.messages.filter((row) => row.role === "user" || row.role === "assistant")
        .map((row) => ({ role: row.role as "user" | "assistant", content: row.content, recommendations: row.recommendations }));
      setMessages(restoreTurnTraces(rows, traceHistory.current.get(id)));
      setTools([]);
      setInterruptedTrace([]);
      clearPreview();
      setProviderError(null);
      setPage("chat");
    } catch (caught) {
      setError(friendlyError(caught, "Could not open that conversation."));
    } finally {
      endOperation();
    }
  }

  function newConversation() {
    if (operation.current) return;
    setVoiceEpoch((current) => current + 1);
    sessionStorage.removeItem("twiggy.active-conversation");
    setConversationId(null);
    setMessages([]);
    setTools([]);
    setInterruptedTrace([]);
    clearPreview();
    setProviderError(null);
    setError(null);
    setNotice(null);
    setDraft("");
    setPage("chat");
  }

  async function refreshAction() {
    if (!beginOperation()) return;
    try {
      await refreshWorkspace();
    } catch (caught) {
      setError(friendlyError(caught, "Could not refresh the workspace."));
    } finally { endOperation(); }
  }

  function invalidateSettingsViews() {
    clearPreview();
    setDiscoverResults([]);
    setDiscoverNote(null);
    setDiscoverSearched(false);
    setDiscoverFailed(false);
  }

  async function saveRequestSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!cart || !profile) return;
    const form = new FormData(event.currentTarget);
    const diet = String(form.get("diet") ?? "") || null;
    const budgetText = String(form.get("budget") ?? "").trim();
    const exclude_allergens = form.getAll("allergens").map(String);
    await updateRequestSettings({ diet, budget: budgetText ? Number(budgetText) : null, exclude_allergens });
  }

  async function updateRequestSettings(patch: { diet?: string | null; budget?: number | null; exclude_allergens?: string[] }) {
    if (!cart || !profile || operation.current) return;
    const removed = patch.exclude_allergens === undefined ? [] : (cart.request_exclude_allergens ?? []).filter((item) => !patch.exclude_allergens!.includes(item));
    if (removed.length && !window.confirm(`Remove request exclusions: ${removed.map((item) => ALLERGEN_LABELS[item as Allergen] ?? item).join(", ")}? Only continue if these exclusions are no longer needed. Saved profile exclusions still apply.`)) return;
    if (!beginOperation()) return;
    try {
      const next = await api<Cart>("/api/cart/request-constraints", {
        method: "PATCH", body: JSON.stringify({ version: cart.version, ...patch }),
      });
      setCart(next);
      invalidateSettingsViews();
      await refreshWorkspace();
      setNotice("Active filters saved. Your saved profile and cart contents have not changed.");
    } catch (caught) {
      setError(friendlyError(caught, "Could not save active filters."));
      await refreshWorkspace().catch(() => undefined);
    } finally { endOperation(); }
  }

  async function saveProfileSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!profile) return;
    const form = new FormData(event.currentTarget);
    const allergens = form.getAll("allergens").map(String);
    const removed = profile.allergens.filter((item) => !allergens.includes(item));
    if (removed.length && !window.confirm(`Remove saved allergen exclusions: ${removed.join(", ")}? Only continue if these preferences are correct.`)) return;
    if (!beginOperation()) return;
    try {
      const next = await api<Profile>("/api/profile", { method: "PATCH", body: JSON.stringify({
        display_name: String(form.get("display_name")), city: String(form.get("city")), address: String(form.get("address")),
        diet: String(form.get("diet")), allergens,
      }) });
      setProfile(next);
      invalidateSettingsViews();
      await refreshWorkspace();
      setNotice("Saved profile updated. Active request restrictions still apply until you change them.");
    } catch (caught) {
      setError(friendlyError(caught, "Could not save your profile."));
    } finally { endOperation(); }
  }

  async function saveBudget(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!profile || !beginOperation()) return;
    const budget = Number(new FormData(event.currentTarget).get("saved_budget"));
    try {
      if (profile.budget !== null && budget > profile.budget) {
        const approval = await api<{ approval_id: string; requested_budget: number }>("/api/profile/budget-requests", { method: "POST", body: JSON.stringify({ budget }) });
        if (!window.confirm(`Approve increasing your saved budget from ₹${profile.budget} to ₹${approval.requested_budget}? This does not place an order.`)) {
          setNotice("Budget increase not approved. Your saved budget is unchanged.");
          return;
        }
        await api<Profile>("/api/profile/budget-requests/confirm", { method: "POST", body: JSON.stringify({ approval_id: approval.approval_id }) });
      } else {
        await api<Profile>("/api/profile", { method: "PATCH", body: JSON.stringify({ budget }) });
      }
      invalidateSettingsViews();
      await refreshWorkspace();
      setNotice("Saved budget updated. Your active request budget still applies if it is lower.");
    } catch (caught) {
      setError(friendlyError(caught, "Could not update the saved budget."));
    } finally { endOperation(); }
  }

  async function updateMemory(clear = false) {
    if (!memory || operation.current) return;
    if (clear && !window.confirm("Clear learned suggestions? Your order history and memory on/off setting will stay unchanged.")) return;
    if (!beginOperation()) return;
    try {
      const next = await api<PreferenceMemory>(clear ? "/api/preferences/memory/clear" : "/api/preferences/memory", {
        method: clear ? "POST" : "PATCH",
        body: clear ? "{}" : JSON.stringify({ enabled: !(memory?.enabled ?? true) }),
      });
      setMemory(next);
      setProfile((current) => current ? { ...current, preference_memory_enabled: next.enabled } : current);
      setNotice(clear ? "Preference memory cleared." : "Preference memory updated.");
    } catch (caught) {
      setError(friendlyError(caught, "Could not update preference memory."));
    } finally { endOperation(); }
  }

  async function cancelOrder(id: string) {
    if (!beginOperation()) return;
    try {
      await api(`/api/orders/${id}/cancel`, { method: "POST", body: "{}" });
      await refreshWorkspace();
    } catch (caught) {
      setError(friendlyError(caught, "Could not cancel the order."));
    } finally { endOperation(); }
  }

  async function raiseDiscoverBudget() {
    const budget = budgetRecovery(cart, profile);
    if (budget === null || !cart || !beginOperation()) return;
    try {
      const next = await api<Cart>("/api/cart/request-constraints", {
        method: "PATCH", body: JSON.stringify({ version: cart.version, budget }),
      });
      setCart(next);
      invalidateSettingsViews();
      await refreshWorkspace();
      setNotice(`Request budget updated to ₹${budget}. Search again with the new limit; saved protections remain active.`);
    } catch (caught) {
      setError(friendlyError(caught, "Could not update the request budget."));
      await refreshWorkspace().catch(() => undefined);
    } finally { endOperation(); }
  }

  async function reorder(order: OrderView) {
    const plan = reorderPlan(order);
    const session = readToken();
    if (!plan || !session || !cart || cart.items.length || !beginOperation()) return;
    let acknowledged = 0;
    try {
      const latest = await api<Cart>("/api/cart", {}, session);
      if (readToken() !== session) return;
      if (latest.items.length) {
        setNotice("Your cart already has items. Review it before reordering.");
        await refreshWorkspace();
        setCartOpen(true);
        return;
      }
      clearPreview();
      for (const item of plan) {
        if (readToken() !== session) return;
        await api("/api/cart/items", { method: "POST", body: JSON.stringify(item) }, session);
        acknowledged++;
      }
      await refreshWorkspace();
      setNotice("Previous dishes added to your cart. Review current prices and safety checks before previewing.");
      setCartOpen(true);
    } catch (caught) {
      clearPreview();
      if (readToken() === session) {
        await refreshWorkspace().catch(() => undefined);
        setError(`Reorder stopped (${acknowledged}/${plan.length} item lines acknowledged). ${friendlyError(caught, "Could not add a dish.")} Review the cart before retrying. No order was placed.`);
        setCartOpen(true);
      }
    } finally { endOperation(); }
  }
  const discoverFilters = `${dietLabel(cart?.effective_diet ?? profile?.diet)} · ${cart?.effective_budget != null ? `₹${cart.effective_budget} limit` : "saved budget"}${[...new Set([...(profile?.allergens ?? []), ...(cart?.request_exclude_allergens ?? [])])].map((allergen) => ` · No ${ALLERGEN_LABELS[allergen as Allergen] ?? allergen}`).join("")}`;
  const visibleDiscover = visibleOrderingRecommendations(sortedDiscover);


  if (!signedIn && publicEvaluation) {
    return (
      <main className="mx-auto min-h-screen max-w-5xl px-5 py-10">
        <button className="text-sm underline" onClick={() => setPublicEvaluation(false)}>
          Back to sign in
        </button>
        <EvaluationPage />
      </main>
    );
  }

  if (!signedIn && token) {
    return <main className="mx-auto max-w-lg space-y-4 px-5 py-16">
      <h1 className="text-2xl font-semibold">Connecting to your workspace</h1>
      <p>The free server may take a moment to wake up.</p>
      {error && <p role="alert">{error}</p>}
      <button className="rounded-xl border px-4 py-2" disabled={busy} onClick={() => void refreshAction()}>Refresh workspace</button>
      <button className="ml-3 underline" disabled={busy} onClick={() => void logout()}>Sign out</button>
    </main>;
  }

  if (!signedIn) {
    return <AuthPage brand={<Brand />} busy={busy} error={error} onAuth={handleAuth}
      onClearError={() => setError(null)} onEvaluation={createEvalSession} onShowcase={() => setPublicEvaluation(true)} />;
  }

  return (
    <div className="genie-app">
      <header className="flex items-center justify-between border-b border-[#eadfce] bg-white px-4 py-3 lg:hidden">
        <Brand />
        <button className="mobile-cart-button" onClick={() => setCartOpen(true)}>
          Cart · {cart ? cartItemCount(cart) : "—"}
        </button>
      </header>

      <div className={`workspace-grid ${showCartSidebar ? "workspace-with-cart" : "workspace-without-cart"}`}>
        <aside className="workspace-sidebar hidden lg:block">
          <Brand />
          <nav className="workspace-nav" aria-label="Main navigation">
            {(
              [
                ["chat", "Genie chat"],
                ["discover", "Discover"],
                ["orders", "Orders"],
                ["profile", "Profile"],
                ["connect", "Genie Connect"],
                ["evaluation", "Evaluation"],
              ] as Array<[Page, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                className={`nav-item ${page === id ? "nav-active" : ""}`} aria-current={page === id ? "page" : undefined}
                onClick={() => setPage(id)}
              >
                <span className="nav-icon" aria-hidden="true">{NAV_ICONS[id]}</span>{label}
              </button>
            ))}
          </nav>
          <button
            className="new-chat-button"
            disabled={busy}
            onClick={newConversation}
          >
            <span aria-hidden="true">＋</span> New conversation
          </button>
          <div className="history-list">
            <p className="sidebar-label">Recent conversations</p>
            {!conversations.length && <p className="text-xs text-[#737870] px-2">Your chats will appear here.</p>}
            {conversations.map((conversation) => (
              <button key={conversation.id} className={`conversation-link ${conversation.id === conversationId ? "conversation-link-active" : ""}`}
                aria-current={conversation.id === conversationId ? "true" : undefined}
                title={conversation.title || "Untitled conversation"} disabled={busy} onClick={() => void openConversation(conversation.id)}>
                <span className="conversation-title">{conversation.title || "Untitled conversation"}</span>
                <span className="conversation-date">{new Date(conversation.updatedAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
              </button>
            ))}
          </div>
        </aside>

        <main className="workspace-main">
          <nav className="mobile-nav lg:hidden" aria-label="Main navigation">
            {(
              [
                ["chat", "Chat"],
                ["discover", "Discover"],
                ["orders", "Orders"],
                ["profile", "Profile"],
                ["connect", "Connect"],
                ["evaluation", "Evaluation"],
              ] as Array<[Page, string]>
            ).map(([id, label]) => (
              <button key={id} className={`mobile-nav-item ${page === id ? "nav-active" : ""}`} aria-current={page === id ? "page" : undefined} onClick={() => setPage(id)}>
                {label}
              </button>
            ))}
          </nav>

          <div className="workspace-topbar">
            <span className="connection-label" title={llm?.configured ? `${llm.provider} / ${llm.model}` : "Model status unknown"}><span className={`connection-dot ${health?.database === "connected" ? "connected" : ""}`} />{profile?.display_name} · {health?.database === "connected" ? "Connected" : "Server status unknown"}</span>
            <button type="button" className="text-xs underline" disabled={busy} onClick={() => void refreshAction()}>Refresh workspace</button>
          </div>
          {notice && <p role="status" className="mt-3 rounded-xl bg-[#e9f4ec] px-3 py-2 text-sm">{notice}</p>}
          {busy && page !== "chat" && <p role="status" className="mt-3 text-sm">Working…</p>}

          {page === "chat" ? (
            <section className="chat-page mt-4 flex flex-1 flex-col">
              <div className="genie-chat-heading">
                <h1 className="page-title">{messages.length ? "Genie chat" : "What are you craving today?"}</h1>
                <span className="genie-capabilities">Hinglish ready <span aria-hidden="true">·</span> Memory {memory ? memory.enabled ? "ON" : "OFF" : profile?.preference_memory_enabled === undefined ? "status unknown" : profile.preference_memory_enabled ? "ON" : "OFF"}</span>
              </div>
              {profile && <p className="consumer-muted mt-2">{profile.city}</p>}
              {profile && cart && <RequestSettings profile={profile} cart={cart} busy={busy} onSave={saveRequestSettings} onClearAllergens={() => void updateRequestSettings({ exclude_allergens: [] })} />}
              <div className="starter-row">
                {STARTERS.map((starter) => (
                  <button key={starter} className="starter-button" disabled={busy} onClick={() => void sendChat(starter)}>
                    {starter}
                  </button>
                ))}
              </div>
              <div className="mt-3 flex items-center gap-3 lg:hidden">
                <button className="text-sm underline" disabled={busy} onClick={newConversation}>New conversation</button>
                <select className="min-w-0 flex-1 rounded-lg border bg-white p-2 text-sm" aria-label="Recent conversations" value={conversationId ?? ""} disabled={busy}
                  onChange={(event) => event.target.value ? void openConversation(event.target.value) : newConversation()}>
                  <option value="">New chat</option>
                  {conversations.map((item) => <option key={item.id} value={item.id}>{item.title || "Untitled conversation"} · {new Date(item.updatedAt).toLocaleDateString()}</option>)}
                </select>
              </div>
              <div className="message-list">
                {messages.length === 0 && <div className="welcome-hero"><div className="welcome-copy"><span className="welcome-icon" aria-hidden="true">✦</span><h2>Something delicious awaits.</h2><p>Tell Genie what you’re craving, your budget, and any ingredients to avoid.</p><button type="button" onClick={() => setPage("discover")}>Explore the menu <span aria-hidden="true">→</span></button></div><div className="welcome-photo food-image food-dosa" role="img" aria-label="Illustrative dosa and chutneys"><span>Illustrative image</span></div></div>}
                {messages.map((message, index) => {
                  const cards = visibleOrderingRecommendations(message.recommendations ?? []);
                  const currentTurn = index === messages.length - 1;
                  return <div key={`${message.role}-${index}`} className="genie-turn">
                    {message.role === "assistant" && <InlineTrace events={message.trace} hasCards={cards.length > 0} />}
                    <article className={`message-bubble ${message.role === "user" ? "message-user" : "message-assistant"} ${cards.length > 0 ? "genie-card-bubble" : ""}`}>
                      {message.role === "assistant" && <span className="message-author"><span aria-hidden="true">✦</span> Genie</span>}
                      <ChatText content={message.content} compact={message.role === "assistant" && cards.length > 0} />
                      {message.role === "assistant" && cards.length > 0 && <GenieDishCards items={cards}
                        busy={busy || !cart} cart={cart} profile={profile} historical={!currentTurn} onSwitch={(item) => void switchRestaurant(item)}
                        onAdd={(dishId) => void addDish(dishId)} onQuantity={(id, qty) => void updateQuantity(id, qty)} />}
                    </article>
                    {message.role === "assistant" && currentTurn && cards.length === 0 && <QuickReplies content={message.content} busy={busy} onReply={(reply) => void sendChat(reply)} />}
                  </div>;
                })}
              </div>
              {interruptedTrace.length > 0 && <InlineTrace events={interruptedTrace} interrupted />}
              {providerError ? (
                <p className="mt-4 rounded-2xl border border-[#e7c7b8] bg-[#fff4ee] px-4 py-3 text-sm">
                  Genie could not finish that request. Review your cart and orders before sending again. You can also browse the catalogue.
                  <button className="ml-2 underline" onClick={() => setPage("discover")}>Open Discover</button>
                </p>
              ) : null}
              {error ? <p role="alert" className="mt-3 rounded-xl border border-[#efc7ba] bg-white p-3 text-[#9b2c2c]">{error}</p> : null}
              {chatPhase && <div role="status" className="genie-live-turn">
                {chatPhase === "Refreshing your cart…" ? <p className="chat-progress"><span className="spinner" />{chatPhase}</p> : <InlineTrace events={tools} live phase={chatPhase} />}
              </div>}
              <div ref={chatEnd} />
              <form
                className="chat-composer"
                onSubmit={(event) => {
                  event.preventDefault();
                  const next = draft.trim();
                  if (!next || operation.current) return;
                  void sendChat(next);
                }}
              >
                <textarea
                  rows={2}
                  className="composer-input"
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      if (!busy && draft.trim()) event.currentTarget.form?.requestSubmit();
                    }
                  }}
                  aria-label="Message Genie"
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder="Ask Genie for your next meal…"
                />
                <VoiceInput key={`${conversationId ?? "new"}-${voiceEpoch}`} busy={busy} onUse={(transcript) => setDraft((current) => appendTranscript(current, transcript))} />
                <button className="send-button" disabled={busy || !draft.trim()} type="submit">
                  {busy ? "Working…" : "Send ↑"}
                </button>
              </form>
            </section>
          ) : null}

          {page === "discover" ? (
            <section className="discover-page mt-4">
              <h1 className="page-title">Discover food</h1>
              <p className="page-description">Find verified dishes and cuisines in {profile?.city ?? "your city"}.</p>
              <form
                className="discover-search"
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  void runDiscover(String(form.get("query") ?? ""));
                }}
              >
                <input className="min-w-0 flex-1 rounded-xl border border-[#eadfce] bg-white px-3 py-2" name="query" aria-label="Search dishes, cuisines or restaurants" placeholder="Try dosa, Chinese or paneer" value={discoverQuery} onChange={(event) => setDiscoverQuery(event.target.value)} />
                <button className="rounded-xl bg-[#E85D24] px-4 py-2 text-white" disabled={busy} type="submit">
                  {discoverLoading ? "Searching…" : "Search"}
                </button>
              </form>
              <div className="discover-category-heading"><h2>Explore by craving</h2><button type="button" className="text-sm underline" disabled={busy} onClick={() => void runDiscover("")}>Browse all</button></div>
              <div className={`category-grid ${discoverSearched ? "categories-compact" : ""}`}>
                {FOOD_CATEGORIES.map(([query, category]) => <button key={query} type="button" disabled={busy} aria-pressed={discoverSearched && discoverSubmitted === query} className="category-button" onClick={() => void runDiscover(query)}><span className={`food-image food-${category}`} aria-hidden="true" /><span>{query}</span></button>)}
              </div>
              <p className="image-disclaimer">Food images are illustrative. To search a restaurant, enter its full name or use restaurant: followed by its name.</p>
              {profile && cart && <RequestSettings id="discover-active-filters" profile={profile} cart={cart} busy={busy} onSave={saveRequestSettings} onClearAllergens={() => void updateRequestSettings({ exclude_allergens: [] })} />}
              {discoverSearched && !discoverLoading && !discoverFailed && discoverSubmitted && <p className="consumer-muted">Results for “{discoverSubmitted}”</p>}
              {discoverLoading && <div aria-label="Searching the catalogue" role="status"><p className="chat-progress mt-3"><span className="spinner" />Searching the catalogue…</p><div className="loading-grid"><span/><span/></div></div>}
              {!discoverLoading && !discoverSearched && !visibleDiscover.length && <div className="discover-empty"><h2>Find something you’ll love</h2><p>Search for a dish or choose a category above.</p><button type="button" className="consumer-primary" disabled={busy} onClick={() => void runDiscover("")}>Browse eligible dishes</button></div>}
              {!discoverLoading && discoverFailed && <div className="recovery-card"><div><h2>Search couldn’t finish</h2><p>Try the search again when connected.</p><button type="button" className="consumer-primary" disabled={busy} onClick={() => void runDiscover(discoverSubmitted)}>Retry search</button></div></div>}
              {!discoverLoading && !discoverFailed && discoverSearched && !visibleDiscover.length && <DiscoverRecovery
                query={discoverSubmitted} filters={discoverFilters} alternatives={false}
                note={discoverNote} budget={budgetRecovery(cart, profile)} busy={busy}
                onClear={() => void runDiscover("")}
                onFilters={() => { const details = document.getElementById("discover-active-filters"); if (details instanceof HTMLDetailsElement) { details.open = true; details.scrollIntoView({ block: "nearest" }); } }}
                onBudget={() => void raiseDiscoverBudget()}
                onGenie={() => { setPage("chat"); setDraft(discoverSubmitted ? `Find alternatives to "${discoverSubmitted}" within my active filters. Recommendations only.` : "Find other meal options within my active filters."); }} />}
              {!discoverLoading && visibleDiscover.length > 0 && <div className="results-bar"><span>{visibleDiscover.length} {discoverSubmitted ? "matching dishes shown" : "eligible dishes shown"}</span><label>Sort <select aria-label="Sort shown results" value={discoverSort} onChange={(event) => setDiscoverSort(event.target.value)}><option value="recommended">Recommended</option><option value="price">Price: low to high</option><option value="eta">Fastest ETA</option><option value="rating">Highest rating</option></select></label></div>}
              <RecommendationGrid items={visibleDiscover} busy={busy || !cart} cart={cart} profile={profile} onSwitch={(item) => void switchRestaurant(item)}
                onAdd={(dishId) => void addDish(dishId)} onQuantity={(id, quantity) => void updateQuantity(id, quantity)} />
            </section>
          ) : null}

          {preview ? (
            <div ref={previewAnchor}><PreviewCard
              preview={preview}
              highValueStage={highValueStage}
              busy={busy}
              onConfirm={() => void confirmPreview()}
              onEdit={() => dismissPreview(true)}
              onCancel={() => dismissPreview()}
            /></div>
          ) : null}
          {page !== "chat" && error ? <p className="mt-3 text-[#9b2c2c]">{error}</p> : null}

          {page === "orders" ? (
            <section className="mt-4 space-y-4">
              <div className="consumer-page-heading"><div><h1 className="page-title">Your orders</h1><p className="page-description">Follow your meal from kitchen to doorstep.</p></div>
                <span className="simulation-pill"><span aria-hidden="true">●</span> {trackingMode === "sse" ? "Live simulation · Connected" : trackingMode === "polling" ? "Simulation · Polling fallback" : activeOrderId ? "Simulation · Connecting…" : "Simulated orders"}</span></div>
              <details className="consumer-details"><summary>About simulated tracking</summary><p>Delivery and timings are simulated; no real food is delivered. Live tracking uses an authenticated connection and falls back to polling when needed.</p></details>
              {orders.length === 0 ? <div className="discover-empty"><h2>No orders yet</h2><p>Find your next meal and confirm a simulated order to track it here.</p><button className="consumer-primary" onClick={() => setPage("discover")}>Explore food</button></div> : null}
              {orders.map((order) => <OrderCard key={order.order_id} order={order} tracking={activeOrderId === order.order_id} busy={busy} cart={cart}
                onTrack={() => setActiveOrderId(order.order_id)} onCancel={() => void cancelOrder(order.order_id)} onReorder={() => void reorder(order)} />)}
            </section>
          ) : null}

          {page === "profile" && profile ? (
            <section className="profile-page mt-4 space-y-3">
              <h1 className="page-title">Your taste profile</h1>
              <p className="page-description">Make Genie yours. Saved protections apply to every order.</p>
              <p className="text-sm text-[#64645e]">{profile.email}</p>
              <form key={JSON.stringify(profile)} onSubmit={saveProfileSettings} className="taste-card space-y-3">
                <h2>Saved preferences</h2>
                <label className="block text-sm">Name<input name="display_name" required maxLength={80} defaultValue={profile.display_name} className="settings-input" /></label>
                <label className="block text-sm">City<select name="city" defaultValue={profile.city} className="settings-input">{CITIES.map((city) => <option key={city}>{city}</option>)}</select></label>
                <label className="block text-sm">Delivery address<input name="address" required minLength={3} maxLength={200} defaultValue={profile.address} className="settings-input" /></label>
                <fieldset><legend className="text-sm font-semibold">Saved diet</legend><div className="taste-pills">{DIET_OPTIONS.map(([id, label]) => <label className="taste-pill" key={id}><input type="radio" name="diet" value={id} defaultChecked={profile.diet === id} /><span className="choice-mark" aria-hidden="true" />{label}</label>)}</div></fieldset>
                <AllergenOptions selected={profile.allergens} label="Saved allergen exclusions" />
                <p className="consumer-muted">Only listed allergens are checked. Ingredients and cross-contact cannot be guaranteed.</p>
                <button disabled={busy} className="rounded-xl bg-[#E85D24] px-4 py-2 text-white">Save profile</button>
              </form>
              <form key={String(profile.budget)} onSubmit={saveBudget} className="taste-card space-y-2">
                <h2>Saved budget</h2>
                <label className="block text-sm">Maximum order total (₹)<input name="saved_budget" type="number" required min="1" max="100000" step="0.01" defaultValue={profile.budget ?? ""} className="settings-input" /></label>
                <p className="text-xs text-[#64645e]">Increases require separate confirmation. A lower active request limit still applies.</p>
                <button disabled={busy} className="rounded-xl border border-[#eadfce] px-4 py-2">Update saved budget</button>
              </form>
              {cart && <RequestSettings profile={profile} cart={cart} busy={busy} onSave={saveRequestSettings} onClearAllergens={() => void updateRequestSettings({ exclude_allergens: [] })} />}
              <MemoryVault memory={memory} busy={busy} onToggle={() => void updateMemory()} onClear={() => void updateMemory(true)} />
              <button className="rounded-xl border border-[#eadfce] px-4 py-2" disabled={busy} onClick={() => void logout()}>
                Log out
              </button>
            </section>
          ) : null}

          {page === "connect" ? <ConnectPage health={health} token={token} /> : null}
          {page === "evaluation" ? <EvaluationPage /> : null}
        </main>

        {showCartSidebar && <aside className="workspace-cart hidden lg:block" aria-label="Cart sidebar">
          {error && <p role="alert" className="mb-3 rounded-xl bg-[#fff0e8] p-3 text-sm text-[#9b2c2c]">{error}</p>}
          <CartPanel cart={cart} receipt={preview?.safety_receipt ?? receipt} busy={busy}
            onQuantity={(id, quantity) => void updateQuantity(id, quantity)}
            onPreview={() => void previewCart()} onClose={() => setCartCollapsed(true)} />
        </aside>}
      </div>

      {!showCartSidebar && <button type="button" className="floating-cart" aria-label={`Open cart, ${cart ? cartItemCount(cart) : "unknown"} items, ${money(cart?.total)}`} onClick={openCart}>
        <span className="floating-cart-icon" aria-hidden="true">▤</span>
        <span><strong>Your cart</strong><small>{cart ? `${cartItemCount(cart)} items · ${money(cart.total)}` : "Not loaded"}</small></span>
        <span aria-hidden="true">→</span>
      </button>}

      {cartOpen && <CartDrawer onClose={() => setCartOpen(false)}>
        {error && <p role="alert" className="mb-3 rounded-xl bg-[#fff0e8] p-3 text-sm text-[#9b2c2c]">{error}</p>}
        {notice && <p role="status" className="mb-3 rounded-xl bg-[#e9f4ec] p-3 text-sm">{notice}</p>}
        <CartPanel cart={cart} receipt={preview?.safety_receipt ?? receipt} busy={busy}
          onQuantity={(id, quantity) => void updateQuantity(id, quantity)}
          onPreview={() => { setCartOpen(false); void previewCart(); }}
          onClose={() => setCartOpen(false)} closeLabel="Close cart" />
      </CartDrawer>}
    </div>
  );
}

function AllergenOptions({ selected, label }: { selected: string[]; label: string }) {
  return <fieldset className="space-y-2"><legend className="text-sm font-semibold">{label}</legend>
    <div className="taste-pills">{CANONICAL_ALLERGENS.map((allergen) =>
      <label key={allergen} className="taste-pill">
        <input type="checkbox" name="allergens" value={allergen} defaultChecked={selected.includes(allergen)} />
        <span className="choice-mark" aria-hidden="true" />{ALLERGEN_LABELS[allergen]}
      </label>)}</div>
  </fieldset>;
}

export function RequestSettings({ id, profile, cart, busy, onSave, onClearAllergens }: { id?: string; profile: Profile; cart: Cart; busy: boolean; onSave: (event: FormEvent<HTMLFormElement>) => void; onClearAllergens: () => void }) {
  const requestAllergens = cart.request_exclude_allergens ?? [];
  const allergenLabel = (item: string) => ALLERGEN_LABELS[item as Allergen] ?? item;
  const effectiveAllergens = [...new Set([...profile.allergens, ...requestAllergens])];
  return <section aria-label="Active ordering filters" className="mt-3 rounded-xl border border-[#eadfce] bg-white p-3 space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <strong className="text-sm">Active ordering filters</strong>
      {!!requestAllergens.length && <button type="button" className="text-xs underline text-[#205943]" disabled={busy} onClick={onClearAllergens}>Clear request exclusions</button>}
    </div>
    <div className="flex flex-wrap gap-2 text-sm" aria-label="Effective restrictions">
      <span className="rounded-md bg-[#e9f4ec] px-2 py-1">{dietLabel(cart.effective_diet ?? profile.diet)}</span>
      <span className="rounded-md bg-[#e9f4ec] px-2 py-1">{cart.effective_budget == null ? "No budget cap" : `Limit ${rupees(cart.effective_budget)}`}</span>
      {effectiveAllergens.length ? effectiveAllergens.map((item) => <span key={item} className="rounded-md bg-[#ffebda] px-2 py-1">No {allergenLabel(item)}</span>) : <span className="rounded-md bg-[#f3f3ed] px-2 py-1">No allergen exclusions set</span>}
    </div>
    <p className="text-xs text-[#535d54]">Saved: {dietLabel(profile.diet)} · {profile.budget == null ? "No budget cap" : rupees(profile.budget)} · Exclusions: {profile.allergens.map(allergenLabel).join(", ") || "None"}</p>
    <p className="text-xs text-[#535d54]">Request: {cart.request_diet ? dietLabel(cart.request_diet) : "Saved diet"} · {cart.request_budget == null ? "Saved budget" : rupees(cart.request_budget)} · Exclusions: {requestAllergens.map(allergenLabel).join(", ") || "None"}</p>
    <details id={id}><summary className="cursor-pointer font-semibold text-sm">Edit active filters</summary>
    <form key={JSON.stringify([cart.request_diet, cart.request_budget, cart.request_exclude_allergens])} onSubmit={onSave} className="mt-3 space-y-3">
      <p className="text-xs text-[#64645e]">These filters apply to Chat, Discover and your cart until you change them or finish an order. They cannot override stricter saved preferences.</p>
      <label className="block text-sm">Request diet<select name="diet" defaultValue={cart.request_diet ?? ""} className="settings-input">
        <option value="">Use saved diet ({dietLabel(profile.diet)})</option>
        {DIET_OPTIONS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label className="block text-sm">Request budget (₹)<input name="budget" type="number" min="1" max="100000" step="0.01" placeholder="Use saved budget" defaultValue={cart.request_budget ?? ""} className="settings-input" /></label>
      <AllergenOptions selected={cart.request_exclude_allergens ?? []} label="Additional allergen exclusions" />
      <p className="text-xs text-[#64645e]">Saved exclusions can only be edited in Profile. Only listed allergens are checked; cross-contact is not verified.</p>
      <button disabled={busy} type="submit" className="rounded-xl bg-[#E85D24] px-4 py-2 text-white text-sm">Apply filters</button>
    </form>
    </details>
  </section>;
}

function ChatText({ content, compact }: { content: string; compact: boolean }) {
  // Keep the complete grounded response in history; avoid duplicating the
  // same catalogue facts when structured cards are already visible.
  if (compact && content.startsWith("These suggestions come from your delivered order history")) {
    return <p>From your delivered orders, rechecked against your active restrictions. Choose a dish if you’d like to add it; nothing is ordered without a fresh preview and your approval.</p>;
  }
  if (compact && content.startsWith("Verified catalogue options.")) {
    const intro = content.split("\n")[1];
    return <p>{intro && !intro.startsWith("- ") ? intro : "I found these menu options matching your request."}</p>;
  }
  const formatted = <div className="chat-text">{content.split("\n").map((line, index) =>
    line.startsWith("- ") ? <p className="chat-list-line" key={index}>• {line.slice(2)}</p> : <p key={index}>{line || "\u00a0"}</p>
  )}</div>;
  if (content.startsWith("Verified catalogue options.")) {
    const options = content.split("\n").filter((line) => line.startsWith("- "));
    return <div className="space-y-3">
      <p className="font-medium">Earlier catalogue results</p>
      <p className="text-xs text-[#5e665f]">Saved prices and simulated ETAs from this turn. Ask Genie for fresh options to order.</p>
      <div className="space-y-2">{options.map((line, index) => {
        const match = line.match(/^- (\S+) (.+?) from (.+?): (₹[\d.]+), (.+), simulated ETA (\d+) min$/);
        return match ? <div key={index} className="legacy-dish">
          <div className="flex justify-between gap-2"><strong>{match[2]}</strong><strong>{match[4]}</strong></div>
          <p className="text-xs">{match[3]} · {match[6]} min · simulated</p>
          <p className="text-xs">{(match[5] ?? "").replaceAll("_", " ")}</p>
        </div> : <p key={index}>{line.slice(2)}</p>;
      })}</div>
      {!options.length && formatted}
    </div>;
  }
  return formatted;
}

function RecommendationGrid({ items, onAdd, onQuantity, onSwitch, busy, cart, profile }: {
  items: Recommendation[]; onSwitch: (item: Recommendation) => void; onAdd: (dishId: string) => void; onQuantity: (id: string, quantity: number) => void; busy: boolean; cart: Cart | null; profile: Profile | null;
}) {
  const visible = visibleOrderingRecommendations(items);
  if (!visible.length) return null;
  return (
    <div className="recommendation-grid">
      {visible.map((item) => {
        const inCart = cart?.items.find((row) => row.dish_id === item.dish_id);
        const blocked = cardAddBlock(item, cart, profile);
        const switching = blocked === "Your cart is from another restaurant.";
        const switchBlock = switching ? cardSwitchBlock(item, cart, profile) : null;
        const category = foodCategory(item.name);
        return <article key={item.dish_id} className="dish-card discover-dish">
          {category ? <div className={`dish-photo food-image food-${category}`} role="img" aria-label={`Illustrative ${category} image`}><span>Illustrative</span></div> : <div className="discover-photo-placeholder"><span aria-hidden="true">♨</span><small>No photo available</small></div>}
          <div className="flex items-start justify-between gap-2">
            <p className="restaurant-label">{item.restaurant_name}</p>
            <span className="rating">★ {item.rating}</span>
          </div>
          <h3 className="text-lg font-semibold leading-snug">{item.name}</h3>
          <div className="flex flex-wrap gap-1.5 text-xs">
            <span className="genie-diet"><span className={`diet-mark diet-${item.veg_type}`} aria-hidden="true" />{item.veg_type === "veg" ? "Veg" : item.veg_type === "egg" ? "Egg" : "Non-veg"}</span>
            {item.jain_friendly && <span className="dish-tag">Jain-friendly</span>}
            <span className="dish-tag">Spice {item.spice_level}/5</span>
          </div>
          <p className="text-xs text-[#5e665f]">Listed allergens: {item.allergens.map((allergen) => allergen.replaceAll("_", " ")).join(", ") || "none listed"}</p>
          <div className="mt-auto flex items-center justify-between gap-2 border-t border-[#eee9df] pt-3">
            <div><p className="text-lg font-semibold">{rupees(item.price)}</p><p className="text-xs text-[#5e665f]">{item.delivery_eta_minutes} min · simulated</p></div>
            {inCart ? <div className="genie-stepper"><button type="button" disabled={busy} aria-label={`Remove one ${item.name}`} onClick={() => onQuantity(inCart.id, inCart.quantity - 1)}>−</button><span>{inCart.quantity}</span><button type="button" disabled={busy || Boolean(blocked) || inCart.quantity >= 20} aria-label={`Add one ${item.name}`} onClick={() => onQuantity(inCart.id, inCart.quantity + 1)}>+</button></div> : switching && !switchBlock ? <button type="button" className="genie-add" disabled={busy} onClick={() => onSwitch(item)}>Switch cart</button> : <button type="button" className="genie-add" disabled={busy || Boolean(blocked)} onClick={() => onAdd(item.dish_id)}>+ Add</button>}
          </div>
          {blocked && <p className="text-xs text-[#8a4b25]">{switching ? switchBlock ?? "Different restaurant · replaces your current cart after confirmation." : blocked}</p>}
        </article>;
      })}
    </div>
  );
}

function ConnectPage({ health, token }: { health: HealthResponse | null; token: string }) {
  const [mcpUrl, setMcpUrl] = useState("http://localhost:3001/mcp");
  const [apiBase, setApiBase] = useState("http://localhost:3001");
  const header = "Authorization: Bearer TOKEN";
  useEffect(() => {
    void fetch(apiUrl("/api/public-config"))
      .then(async (response) => (await response.json()) as { mcp_url?: string; public_api_url?: string })
      .then((body) => {
        if (body.mcp_url) setMcpUrl(body.mcp_url);
        if (body.public_api_url) setApiBase(body.public_api_url.replace(/\/$/, ""));
      })
      .catch(() => undefined);
  }, []);
  return (
    <section className="mt-4 max-w-3xl space-y-4">
      <h1 className="text-3xl font-semibold">Genie Connect</h1>
      <p>Connect an external MCP client to the same authenticated commerce tools Genie uses.</p>
      <p>Health: {health ? `${health.status} / ${health.database}` : "checking…"}</p>
      <CopyRow label="MCP endpoint" value={mcpUrl} />
      <p>Transport: Streamable HTTP</p>
      <CopyRow label="Auth header" value={header} />
      <p className="text-sm">Current session token is masked: {maskToken(token)}. Do not put tokens in URLs.</p>
      <CopyRow
        label="Eval token request"
        value={`curl -X POST ${apiBase}/api/eval/token -H "Content-Type: application/json" -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'`}
      />
      <div>
        <h2 className="text-xl font-semibold">Required tools</h2>
        <ul className="mt-2 space-y-3 text-sm">
          {CONNECT_TOOLS.map((tool) => (
            <li key={tool.name} className="rounded-2xl border border-[#eadfce] bg-white p-3">
              <p className="font-semibold">{tool.name}</p>
              <p>{tool.description}</p>
              <p className="mt-1 text-[#5c5c58]">Inputs: {tool.inputs}</p>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm">
          Extra cart tools: <code>update_cart</code> (`cart_item_id`, `quantity`), <code>remove_from_cart</code> (`cart_item_id`), and{" "}
          <code>replace_cart_item</code> (`cart_item_id`, `dish_id`, optional `quantity`).
        </p>
        <p className="mt-2 text-sm">
          This is bearer-token auth for local judging. It is not a full OAuth login for clients that require OAuth.
        </p>
      </div>
      <div className="text-sm">
        <h2 className="text-xl font-semibold">Connect a client</h2>
        <ol className="mt-2 list-decimal pl-5">
          <li>Create a token with signup, login, or POST {apiBase}/api/eval/token.</li>
          <li>Open MCP Inspector or another Streamable HTTP client.</li>
          <li>Use URL {mcpUrl} and header Authorization: Bearer TOKEN.</li>
          <li>Connect, list tools, and call a read-only tool such as search_restaurants or view_cart.</li>
        </ol>
        <p className="mt-2">Do not put tokens in URLs, screenshots, or chat.</p>
      </div>
      <details className="rounded-2xl border border-[#eadfce] bg-white p-3 text-sm">
        <summary className="cursor-pointer font-semibold">Local development only</summary>
        <ol className="mt-2 list-decimal pl-5">
          <li>Start the API with npm run dev:server.</li>
          <li>The local MCP URL is http://localhost:3001/mcp unless PUBLIC_API_URL or MCP_BASE_URL is set.</li>
          <li>Create a token with POST http://localhost:3001/api/eval/token.</li>
          <li>Inspector usually runs at http://localhost:6274. That origin is allowed only outside production.</li>
        </ol>
      </details>
    </section>
  );
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copyStatus, setCopyStatus] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopyStatus("Copied");
    } catch {
      setCopyStatus("Could not copy. Select the text above.");
    }
  }
  return (
    <div className="rounded-2xl border border-[#eadfce] bg-white p-3">
      <p className="text-sm font-semibold">{label}</p>
      <code className="mt-1 block overflow-auto text-xs">{value}</code>
      <button className="mt-2 text-sm underline" onClick={() => void copy()}>
        Copy
      </button>
      {copyStatus && <span className="ml-2 text-xs" role="status">{copyStatus}</span>}
    </div>
  );
}
