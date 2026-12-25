import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { HealthResponse } from "@twiggy/contracts";
import { api, apiUrl, maskToken, readToken, streamChat, streamOrderEvents, writeToken } from "./api";
import { EvaluationPage } from "./EvaluationPage";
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

const STARTERS = [
  "Something spicy under ₹300.",
  "Find me a Jain lunch.",
  "A quick vegetarian dinner.",
  "I want my usual.",
  "Find a dessert under ₹150.",
];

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
  const [tools, setTools] = useState<ToolTrace[]>([]);
  const [discoverResults, setDiscoverResults] = useState<Recommendation[]>([]);
  const [chatRecommendations, setChatRecommendations] = useState<Recommendation[]>([]);
  const [discoverNote, setDiscoverNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [providerError, setProviderError] = useState<string | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "signup">("signup");
  const [publicEvaluation, setPublicEvaluation] = useState(false);
  const [trackingMode, setTrackingMode] = useState<"sse" | "polling" | null>(null);
  const [memory, setMemory] = useState<PreferenceMemory | null>(null);

  const signedIn = Boolean(token && profile);

  async function refreshWorkspace() {
    if (!readToken()) return;
    const [nextProfile, nextCart, nextReceipt, nextOrders, nextConversations, nextMemory] = await Promise.all([
      api<Profile>("/api/profile"),
      api<Cart>("/api/cart"),
      api<SafetyReceipt>("/api/orders/safety-receipt"),
      api<{ orders: OrderView[] }>("/api/orders"),
      api<{ conversations: ConversationSummary[] }>("/api/conversations"),
      api<PreferenceMemory>("/api/preferences/memory"),
    ]);
    setProfile(nextProfile);
    setCart((current) => {
      if (preview && current && current.version !== nextCart.version) {
        setPreview(null);
        setPendingConfirmation(null);
        setHighValueStage(false);
      }
      return nextCart;
    });
    setReceipt(nextReceipt);
    setOrders(nextOrders.orders);
    setConversations(nextConversations.conversations);
    setMemory(nextMemory);
  }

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
    void refreshWorkspace().catch((caught: unknown) => {
      setError(caught instanceof Error ? caught.message : "Could not load your workspace.");
    });
  }, [token]);

  useEffect(() => {
    if (!activeOrderId || !token) {
      setTrackingMode(null);
      return;
    }

    const applyOrder = (order: OrderView) => {
      setOrders((current) => [order, ...current.filter((item) => item.order_id !== order.order_id)]);
    };

    let cancelled = false;
    let pollTimer: number | undefined;
    let retryTimer: number | undefined;
    let retries = 0;
    const controller = new AbortController();

    const startPolling = () => {
      if (cancelled || pollTimer !== undefined) return;
      setTrackingMode("polling");
      pollTimer = window.setInterval(() => {
        void api<OrderView>(`/api/orders/${activeOrderId}`)
          .then(applyOrder)
          .catch(() => undefined);
      }, 3000);
    };

    const connect = () => {
      if (cancelled) return;
      void streamOrderEvents(
        activeOrderId,
        (event) => {
          const order = event.order as OrderView | undefined;
          if (order?.order_id) {
            applyOrder(order);
            setTrackingMode("sse");
          }
        },
        controller.signal,
      )
        .then(() => {
          if (cancelled) return;
          if (retries < 2) {
            retries += 1;
            retryTimer = window.setTimeout(connect, 1000);
            return;
          }
          startPolling();
        })
        .catch(() => {
          if (cancelled || controller.signal.aborted) return;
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

  async function handleAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    try {
      if (authMode === "signup") {
        const result = await api<{ token: string }>(
          "/api/auth/signup",
          {
            method: "POST",
            body: JSON.stringify({
              email: String(form.get("email") ?? ""),
              password: String(form.get("password") ?? ""),
              display_name: String(form.get("display_name") ?? ""),
              city: String(form.get("city") ?? "Bengaluru"),
              address: String(form.get("address") ?? ""),
              diet: String(form.get("diet") ?? "veg"),
              allergens: String(form.get("allergens") ?? "")
                .split(",")
                .map((value) => value.trim())
                .filter(Boolean),
              budget: Number(form.get("budget") ?? 500),
            }),
          },
          "",
        );
        writeToken(result.token);
        setToken(result.token);
      } else {
        const result = await api<{ token: string }>(
          "/api/auth/login",
          {
            method: "POST",
            body: JSON.stringify({
              email: String(form.get("email") ?? ""),
              password: String(form.get("password") ?? ""),
            }),
          },
          "",
        );
        writeToken(result.token);
        setToken(result.token);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Authentication failed.");
    } finally {
      setBusy(false);
    }
  }

  async function createEvalSession() {
    setBusy(true);
    setError(null);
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
      setError(caught instanceof Error ? caught.message : "Could not create an evaluation session.");
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    try {
      await api("/api/auth/logout", { method: "POST" });
    } catch {
      // Local session is cleared even if the server token is already gone.
    }
    writeToken("");
    setToken("");
    setProfile(null);
    setMemory(null);
    setCart(null);
    setPreview(null);
    setMessages([]);
    setConversationId(null);
  }

  async function sendChat(message: string, approve = false) {
    if (!token) {
      setError("Sign in before chatting with Genie.");
      return;
    }
    setBusy(true);
    setError(null);
    setProviderError(null);
    setChatRecommendations([]);
    setMessages((current) => [...current, { role: "user", content: message }]);
    let assistant = "";
    try {
      await streamChat({ message, conversation_id: conversationId ?? undefined, approve }, (event) => {
        if (event.type === "token" && typeof event.text === "string") {
          assistant += event.text;
        }
        if (event.type === "tool" && typeof event.name === "string") {
          setTools((current) => [
            ...current,
            {
              name: event.name as string,
              status: String(event.status ?? ""),
              duration_ms: typeof event.duration_ms === "number" ? event.duration_ms : undefined,
              summary: String(event.summary ?? ""),
              input_summary: typeof event.input_summary === "string" ? event.input_summary : undefined,
              result_summary: typeof event.result_summary === "string" ? event.result_summary : undefined,
              error: typeof event.error === "string" ? event.error : undefined,
            },
          ]);
          if (event.status === "succeeded") {
            if (event.name !== "preview_order" && event.name !== "view_cart" && event.name !== "search_restaurants" && event.name !== "get_menu") {
              setPreview(null);
              setPendingConfirmation(null);
              setHighValueStage(false);
            }
            void refreshWorkspace().catch(() => undefined);
          }
        }
        if (event.type === "preview" && event.preview && typeof event.preview === "object") {
          const nextPreview = event.preview as Preview;
          setPreview(nextPreview);
          if (nextPreview.safety_receipt) setReceipt(nextPreview.safety_receipt);
        }
        if (event.type === "recommendations" && Array.isArray(event.recommendations)) {
          setChatRecommendations(event.recommendations as Recommendation[]);
        }
        if (event.type === "error") {
          const messageText = String(event.message ?? event.error ?? "Chat failed.");
          if (
            event.error === "LLM_PROVIDER_ERROR" ||
            event.error === "LLM_NOT_CONFIGURED" ||
            /provider|timed out|503|unavailable/i.test(messageText)
          ) {
            setProviderError(messageText);
          } else {
            setError(messageText);
          }
        }
        if (event.type === "done") {
          if (typeof event.conversation_id === "string") setConversationId(event.conversation_id);
          const finalText =
            typeof event.message === "string" && event.message ? event.message : assistant;
          if (finalText) setMessages((current) => [...current, { role: "assistant", content: finalText }]);
          if (event.status === "AWAITING_HIGH_VALUE_CONFIRMATION") setHighValueStage(true);
          if (
            event.status !== "AWAITING_CONFIRMATION" &&
            event.status !== "AWAITING_HIGH_VALUE_CONFIRMATION"
          ) {
            setPreview(null);
            setHighValueStage(false);
            setPendingConfirmation(null);
          }
          if (event.status === "ORDER_PLACED") {
            setPreview(null);
            setHighValueStage(false);
            setPendingConfirmation(null);
          }
          void refreshWorkspace().catch(() => undefined);
        }
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Chat failed.");
    } finally {
      setBusy(false);
    }
  }

  async function addDish(dishId: string) {
    setBusy(true);
    setError(null);
    try {
      await api("/api/cart/items", { method: "POST", body: JSON.stringify({ dish_id: dishId, quantity: 1 }) });
      setPreview(null);
      setPendingConfirmation(null);
      await refreshWorkspace();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not add that dish.");
    } finally {
      setBusy(false);
    }
  }

  async function updateQuantity(itemId: string, quantity: number) {
    setBusy(true);
    setError(null);
    try {
      if (quantity < 1) {
        await api(`/api/cart/items/${itemId}`, { method: "DELETE" });
      } else {
        await api(`/api/cart/items/${itemId}`, { method: "PATCH", body: JSON.stringify({ quantity }) });
      }
      setPreview(null);
      setPendingConfirmation(null);
      await refreshWorkspace();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update the cart.");
    } finally {
      setBusy(false);
    }
  }

  async function previewCart() {
    setBusy(true);
    setError(null);
    try {
      const next = await api<Preview>("/api/orders/preview", { method: "POST", body: "{}" });
      setPreview(next);
      setPendingConfirmation(next.confirmation_id ?? null);
      setHighValueStage(false);
      if (next.safety_receipt) setReceipt(next.safety_receipt);
      await refreshWorkspace();
    } catch (caught) {
      setPreview(null);
      setPendingConfirmation(null);
      setError(caught instanceof Error ? caught.message : "Preview failed.");
      await refreshWorkspace().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  async function confirmPreview() {
    if (conversationId && preview && !pendingConfirmation) {
      await sendChat(highValueStage ? "Confirm order." : "Yes, place the order.", true);
      return;
    }
    if (!pendingConfirmation) {
      setError("Preview the cart before confirming.");
      return;
    }
    setBusy(true);
    setError(null);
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
        setError(failed.message);
      }
    } finally {
      setBusy(false);
    }
  }

  async function runDiscover(query: string) {
    setBusy(true);
    setError(null);
    try {
      const result = await api<{
        recommendations: Recommendation[];
        no_match_message: string | null;
        exact_match: boolean;
      }>("/api/smart-basket", {
        method: "POST",
        body: JSON.stringify({ query, limit: 3 }),
      });
      setDiscoverResults(result.recommendations);
      setDiscoverNote(result.exact_match ? null : result.no_match_message);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Discover failed.");
    } finally {
      setBusy(false);
    }
  }

  async function openConversation(id: string) {
    const result = await api<{ messages: Array<{ role: string; content: string }> }>(`/api/conversations/${id}`);
    setConversationId(id);
    setMessages(
      result.messages
        .filter((row) => row.role === "user" || row.role === "assistant")
        .map((row) => ({ role: row.role as "user" | "assistant", content: row.content })),
    );
    setChatRecommendations([]);
    setTools([]);
    setPage("chat");
  }

  const activeOrder = useMemo(
    () => orders.find((order) => order.order_id === activeOrderId) ?? orders[0] ?? null,
    [orders, activeOrderId],
  );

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

  if (!signedIn) {
    return (
      <main className="mx-auto flex min-h-screen max-w-xl flex-col gap-6 px-5 py-10">
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-[#E85D24]">Twiggy Genie</p>
        <h1 className="text-4xl font-semibold">What are you craving today?</h1>
        <p className="text-[#3d3d3a]">
          Sign in to use the real cart, Safety Receipt, and Genie chat. Tokens stay in this browser session only.
        </p>
        <form className="space-y-3 rounded-3xl border border-[#eadfce] bg-white p-5" onSubmit={(event) => void handleAuth(event)}>
          {authMode === "signup" ? (
            <>
              <input className="w-full rounded-xl border border-[#eadfce] px-3 py-2" name="display_name" placeholder="Name" required />
              <input className="w-full rounded-xl border border-[#eadfce] px-3 py-2" name="address" placeholder="Delivery address" required />
              <select className="w-full rounded-xl border border-[#eadfce] px-3 py-2" name="city" defaultValue="Bengaluru">
                {CITIES.map((city) => (
                  <option key={city}>{city}</option>
                ))}
              </select>
              <select className="w-full rounded-xl border border-[#eadfce] px-3 py-2" name="diet" defaultValue="veg">
                <option value="veg">Vegetarian</option>
                <option value="jain">Jain</option>
                <option value="eggetarian">Eggetarian</option>
                <option value="nonveg">Non-vegetarian</option>
              </select>
              <input className="w-full rounded-xl border border-[#eadfce] px-3 py-2" name="allergens" placeholder="Allergens, comma separated" />
              <input className="w-full rounded-xl border border-[#eadfce] px-3 py-2" name="budget" type="number" defaultValue={500} />
            </>
          ) : null}
          <input className="w-full rounded-xl border border-[#eadfce] px-3 py-2" name="email" type="email" placeholder="Email" required />
          <input className="w-full rounded-xl border border-[#eadfce] px-3 py-2" name="password" type="password" placeholder="Password, at least 8 characters" required />
          <button className="w-full rounded-xl bg-[#E85D24] px-4 py-2 text-white" disabled={busy} type="submit">
            {authMode === "signup" ? "Create account" : "Log in"}
          </button>
        </form>
        <div className="flex flex-wrap gap-3 text-sm">
          <button className="underline" onClick={() => setAuthMode(authMode === "signup" ? "login" : "signup")}>
            {authMode === "signup" ? "Already have an account? Log in" : "Need an account? Sign up"}
          </button>
          <button className="underline" disabled={busy} onClick={() => void createEvalSession()}>
            Start an evaluation session
          </button>
          <button className="underline" onClick={() => setPublicEvaluation(true)}>
            View evaluation showcase
          </button>
        </div>
        <p className="text-sm text-[#5c5c58]">
          An evaluation session creates a fresh isolated user on this server. It works for local development and the deployed app.
        </p>
        {error ? <p className="text-[#9b2c2c]">{error}</p> : null}
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-[#FFF9F2] text-[#20201E]">
      <header className="flex items-center justify-between border-b border-[#eadfce] bg-white px-4 py-3 lg:hidden">
        <strong>Twiggy Genie</strong>
        <button className="rounded-xl border border-[#eadfce] px-3 py-1" onClick={() => setCartOpen(true)}>
          Cart {cart?.items.length ?? 0}
        </button>
      </header>

      <div className="mx-auto grid min-h-screen max-w-[1440px] lg:grid-cols-[240px_minmax(0,1fr)_340px]">
        <aside className="hidden border-r border-[#eadfce] bg-white p-5 lg:block">
          <p className="text-sm font-semibold uppercase tracking-[0.2em] text-[#E85D24]">Twiggy Genie</p>
          <nav className="mt-6 space-y-2">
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
                className={`block w-full rounded-xl px-3 py-2 text-left ${page === id ? "bg-[#FFF1E8] text-[#E85D24]" : ""}`}
                onClick={() => setPage(id)}
              >
                {label}
              </button>
            ))}
          </nav>
          <button
            className="mt-6 w-full rounded-xl border border-[#eadfce] px-3 py-2"
            onClick={() => {
              setConversationId(null);
              setMessages([]);
              setTools([]);
              setPreview(null);
              setChatRecommendations([]);
            }}
          >
            New conversation
          </button>
          <div className="mt-6 space-y-2 text-sm">
            <p className="font-semibold">Recent conversations</p>
            {conversations.map((conversation) => (
              <button key={conversation.id} className="block w-full truncate text-left" onClick={() => void openConversation(conversation.id)}>
                {conversation.status} · {conversation.id.slice(-6)}
              </button>
            ))}
          </div>
        </aside>

        <main className="flex min-h-screen flex-col px-4 py-5 lg:px-6">
          <div className="mb-4 flex flex-wrap gap-2 lg:hidden">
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
              <button key={id} className={`rounded-full px-3 py-1 text-sm ${page === id ? "bg-[#20201E] text-white" : "bg-white"}`} onClick={() => setPage(id)}>
                {label}
              </button>
            ))}
          </div>

          <p className="text-sm text-[#5c5c58]">
            {health ? `${health.status} / ${health.database}` : "checking server…"} ·{" "}
            {llm?.configured ? `${llm.provider} / ${llm.model}` : "model provider unavailable"} · {profile?.display_name}
          </p>

          {page === "chat" ? (
            <section className="mt-4 flex flex-1 flex-col">
              <h1 className="text-3xl font-semibold">What are you craving today?</h1>
              <div className="mt-3 flex flex-wrap gap-2">
                {profile ? (
                  <>
                    <span className="rounded-full bg-white px-3 py-1 text-sm">{profile.diet}</span>
                    <span className="rounded-full bg-white px-3 py-1 text-sm">{profile.city}</span>
                    <span className="rounded-full bg-white px-3 py-1 text-sm">Budget {rupees(profile.budget)}</span>
                    {profile.allergens.map((allergen) => (
                      <span key={allergen} className="rounded-full bg-white px-3 py-1 text-sm">
                        No {allergen}
                      </span>
                    ))}
                  </>
                ) : null}
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                {STARTERS.map((starter) => (
                  <button key={starter} className="rounded-full border border-[#eadfce] bg-white px-3 py-1 text-sm" onClick={() => void sendChat(starter)}>
                    {starter}
                  </button>
                ))}
              </div>
              <div className="mt-5 flex-1 space-y-3">
                {messages.map((message, index) => (
                  <article
                    key={`${message.role}-${index}`}
                    className={`max-w-2xl rounded-2xl px-4 py-3 ${message.role === "user" ? "ml-auto bg-[#20201E] text-white" : "bg-white"}`}
                  >
                    {message.content}
                  </article>
                ))}
              </div>
              {chatRecommendations.length > 0 ? (
                <>
                  <p className="mt-4 text-sm">
                    These cards came from this Genie turn’s verified catalogue or delivered-order memory. Prices, restaurant
                    names, diet, allergens, and simulated ETAs are rendered from backend data. Adding a card does not place an
                    order.
                  </p>
                  <RecommendationGrid
                    items={visibleOrderingRecommendations(chatRecommendations)}
                    onAdd={(dishId) => void addDish(dishId)}
                  />
                </>
              ) : null}
              {providerError ? (
                <p className="mt-4 rounded-2xl border border-[#e7c7b8] bg-[#fff4ee] px-4 py-3 text-sm">
                  The model provider is unavailable. {providerError} Catalogue search, cart, and checkout still work.
                </p>
              ) : null}
              {error ? <p className="mt-3 text-[#9b2c2c]">{error}</p> : null}
              <form
                className="sticky bottom-0 mt-4 flex gap-2 bg-[#FFF9F2] py-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  const next = draft.trim();
                  if (!next) return;
                  setDraft("");
                  void sendChat(next);
                }}
              >
                <input
                  className="flex-1 rounded-xl border border-[#eadfce] bg-white px-3 py-2"
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder="Ask Genie for food"
                />
                <button className="rounded-xl bg-[#20201E] px-4 py-2 text-white" disabled={busy} type="submit">
                  Send
                </button>
              </form>
              <ToolTracePanel tools={tools} />
            </section>
          ) : null}

          {page === "discover" ? (
            <section className="mt-4">
              <h1 className="text-3xl font-semibold">Discover food</h1>
              <p className="mt-2 text-sm">Catalogue search from Smart Basket. These cards are not Genie model recommendations.</p>
              <form
                className="mt-4 flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  void runDiscover(String(form.get("query") ?? "dosa"));
                }}
              >
                <input className="flex-1 rounded-xl border border-[#eadfce] bg-white px-3 py-2" name="query" defaultValue="dosa" />
                <button className="rounded-xl bg-[#E85D24] px-4 py-2 text-white" disabled={busy} type="submit">
                  Search
                </button>
              </form>
              {discoverNote ? <p className="mt-3 text-sm">{discoverNote}</p> : null}
              <RecommendationGrid
                items={visibleOrderingRecommendations(discoverResults)}
                onAdd={(dishId) => void addDish(dishId)}
              />
            </section>
          ) : null}

          {preview ? (
            <PreviewCard
              preview={preview}
              highValueStage={highValueStage}
              busy={busy}
              onConfirm={() => void confirmPreview()}
              onEdit={() => {
                setPreview(null);
                setPendingConfirmation(null);
                setCartOpen(true);
              }}
              onCancel={() => {
                setPreview(null);
                setPendingConfirmation(null);
                setHighValueStage(false);
              }}
            />
          ) : null}
          {page !== "chat" && error ? <p className="mt-3 text-[#9b2c2c]">{error}</p> : null}

          {page === "orders" ? (
            <section className="mt-4 space-y-4">
              <h1 className="text-3xl font-semibold">Orders</h1>
              <p className="text-sm">
                Simulated tracking uses an authenticated live connection for the selected order. If that connection fails, the page
                falls back to polling. Delivery and timings are simulated; no real food is being delivered.
              </p>
              {trackingMode ? (
                <p className="text-sm">
                  Tracking mode: {trackingMode === "sse" ? "live simulated updates" : "polling fallback"}.
                </p>
              ) : null}
              {orders.length === 0 ? <p>No orders yet.</p> : null}
              {orders.map((order) => (
                <article key={order.order_id} className="rounded-2xl border border-[#eadfce] bg-white p-4">
                  <p className="font-semibold">
                    {order.restaurant.name} · {order.status}
                  </p>
                  <p className="text-sm">{order.simulation_note}</p>
                  <p className="text-sm">
                    Total {rupees(order.total)} · Simulated ETA {order.delivery_eta_minutes} min
                  </p>
                  <ol className="mt-2 text-sm">
                    {order.history.map((entry) => (
                      <li key={`${entry.status}-${entry.at}`}>
                        {entry.status} · {new Date(entry.at).toLocaleTimeString()}
                      </li>
                    ))}
                  </ol>
                  <button className="mt-3 text-sm underline" onClick={() => setActiveOrderId(order.order_id)}>
                    Track this order
                  </button>
                  {["PLACED", "ACCEPTED"].includes(order.status) ? (
                    <button
                      className="ml-4 text-sm underline"
                      onClick={() =>
                        void api(`/api/orders/${order.order_id}/cancel`, { method: "POST", body: "{}" }).then(() => refreshWorkspace())
                      }
                    >
                      Cancel
                    </button>
                  ) : null}
                </article>
              ))}
              {activeOrder ? <p className="text-sm">Watching {activeOrder.order_id}.</p> : null}
            </section>
          ) : null}

          {page === "profile" && profile ? (
            <section className="mt-4 max-w-xl space-y-3">
              <h1 className="text-3xl font-semibold">Profile</h1>
              <p>{profile.email}</p>
              <p>
                {profile.diet} · {profile.city} · Budget {rupees(profile.budget)}
              </p>
              <p>{profile.address}</p>
              <p>Allergens: {profile.allergens.join(", ") || "none saved"}</p>
              <p className="text-sm">Session token: {maskToken(token)}</p>
              <div className="rounded-2xl border border-[#eadfce] bg-white p-4">
                <h2 className="text-xl font-semibold">Preference memory</h2>
                <p className="mt-2 text-sm">
                  {memory?.data_used ??
                    "Preference memory uses only this account’s delivered simulated orders. It never places an order."}
                </p>
                <p className="mt-2 text-sm">
                  Status: {memory?.enabled === false ? "opted out" : "on"} · Delivered orders used:{" "}
                  {memory?.completed_order_count ?? 0}
                </p>
                {memory?.suggestions?.length ? (
                  <ul className="mt-2 list-disc pl-5 text-sm">
                    {memory.suggestions.map((item) => (
                      <li key={item.dish_id}>
                        {item.name} from {item.restaurant_name} · ₹{item.price}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-sm">No eligible usual-item suggestions yet.</p>
                )}
                <div className="mt-3 flex flex-wrap gap-3">
                  <button
                    className="rounded-xl border border-[#eadfce] px-4 py-2"
                    onClick={() =>
                      void api<PreferenceMemory>("/api/preferences/memory", {
                        method: "PATCH",
                        body: JSON.stringify({ enabled: !(memory?.enabled ?? true) }),
                      }).then((next) => {
                        setMemory(next);
                        void refreshWorkspace();
                      })
                    }
                  >
                    {memory?.enabled === false ? "Turn memory on" : "Opt out of memory"}
                  </button>
                  <button
                    className="rounded-xl border border-[#eadfce] px-4 py-2"
                    onClick={() =>
                      void api<PreferenceMemory>("/api/preferences/memory/clear", { method: "POST", body: "{}" }).then(
                        (next) => {
                          setMemory(next);
                          void refreshWorkspace();
                        },
                      )
                    }
                  >
                    Clear memory
                  </button>
                </div>
              </div>
              <button className="rounded-xl border border-[#eadfce] px-4 py-2" onClick={() => void logout()}>
                Log out
              </button>
            </section>
          ) : null}

          {page === "connect" ? <ConnectPage health={health} token={token} /> : null}
          {page === "evaluation" ? <EvaluationPage /> : null}
        </main>

        <aside className="hidden border-l border-[#eadfce] bg-white p-5 lg:block">
          <CartPanel
            cart={cart}
            receipt={preview?.safety_receipt ?? receipt}
            busy={busy}
            onQuantity={(id, quantity) => void updateQuantity(id, quantity)}
            onPreview={() => void previewCart()}
          />
        </aside>
      </div>

      {cartOpen ? (
        <div className="fixed inset-0 z-20 bg-black/30 lg:hidden" onClick={() => setCartOpen(false)}>
          <div className="absolute inset-x-0 bottom-0 max-h-[85vh] overflow-auto rounded-t-3xl bg-white p-5" onClick={(event) => event.stopPropagation()}>
            <CartPanel
              cart={cart}
              receipt={preview?.safety_receipt ?? receipt}
              busy={busy}
              onQuantity={(id, quantity) => void updateQuantity(id, quantity)}
              onPreview={() => void previewCart()}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function RecommendationGrid({ items, onAdd }: { items: Recommendation[]; onAdd: (dishId: string) => void }) {
  const visible = visibleOrderingRecommendations(items);
  if (visible.length === 0) return null;
  return (
    <div className="mt-4 grid gap-3 md:grid-cols-2">
      {visible.map((item) => (
        <article key={item.dish_id} className="rounded-2xl border border-[#eadfce] bg-white p-4">
          <p className="text-xs uppercase tracking-[0.16em] text-[#E85D24]">{item.restaurant_name}</p>
          <h2 className="text-xl font-semibold">{item.name}</h2>
          <p className="text-sm">
            {rupees(item.price)} · {item.rating} · {item.veg_type}
            {item.jain_friendly ? " · Jain-friendly" : ""} · spice {item.spice_level}
          </p>
          <p className="text-sm">Allergens: {item.allergens.join(", ") || "none listed"}</p>
          <p className="text-sm">Simulated ETA {item.delivery_eta_minutes} min</p>
          <p className="mt-2 text-sm">{item.explanation}</p>
          <button className="mt-3 rounded-xl bg-[#28785A] px-3 py-2 text-white" onClick={() => onAdd(item.dish_id)}>
            Add to cart
          </button>
        </article>
      ))}
    </div>
  );
}

function CartPanel({
  cart,
  receipt,
  busy,
  onQuantity,
  onPreview,
}: {
  cart: Cart | null;
  receipt: SafetyReceipt | null;
  busy: boolean;
  onQuantity: (id: string, quantity: number) => void;
  onPreview: () => void;
}) {
  return (
    <div className="space-y-4">
      <h2 className="text-xl font-semibold">Live cart</h2>
      {!cart || cart.items.length === 0 ? <p className="text-sm">Your cart is empty.</p> : null}
      {cart?.restaurant ? (
        <p className="text-sm">
          {cart.restaurant.name} · {cart.restaurant.is_open ? "open" : "closed"}
        </p>
      ) : null}
      {cart?.items.map((item) => (
        <div key={item.id} className="rounded-xl bg-[#FFF9F2] p-3 text-sm">
          <p className="font-semibold">{item.name}</p>
          <p>
            {rupees(item.unit_price)} · {rupees(item.line_total)}
          </p>
          <div className="mt-2 flex items-center gap-2">
            <button className="rounded-lg border px-2" onClick={() => onQuantity(item.id, item.quantity - 1)}>
              −
            </button>
            <span>{item.quantity}</span>
            <button className="rounded-lg border px-2" onClick={() => onQuantity(item.id, item.quantity + 1)}>
              +
            </button>
            <button className="ml-auto underline" onClick={() => onQuantity(item.id, 0)}>
              Remove
            </button>
          </div>
        </div>
      ))}
      <p className="text-sm">Subtotal {rupees(cart?.subtotal)}</p>
      <p className="text-sm">Fees {rupees(cart?.fees)}</p>
      <p className="font-semibold">Total {rupees(cart?.total)}</p>
      {cart?.delivery_eta_minutes ? (
        <p className="text-sm">
          Simulated ETA {cart.delivery_eta_minutes} min from cart preparation time and the documented travel formula.
        </p>
      ) : null}
      <p className="text-sm">
        Saved budget {rupees(cart?.budget)}
        {cart?.request_budget != null ? ` · Request budget ${rupees(cart.request_budget)}` : ""}
        {" · "}
        {cart?.budget_ok ? "within the stricter applicable budget" : "over the stricter applicable budget"}
      </p>
      {cart?.request_exclude_allergens && cart.request_exclude_allergens.length > 0 ? (
        <p className="text-sm">Active request allergen exclusions: {cart.request_exclude_allergens.join(", ")}</p>
      ) : null}
      <button className="w-full rounded-xl bg-[#E85D24] px-4 py-2 text-white" disabled={busy || !cart?.items.length} onClick={onPreview}>
        Preview order
      </button>
      <SafetyReceiptPanel receipt={receipt} />
    </div>
  );
}

function SafetyReceiptPanel({ receipt }: { receipt: SafetyReceipt | null }) {
  return (
    <details className="rounded-2xl border border-[#eadfce] p-3" open>
      <summary className="cursor-pointer font-semibold">Safety Receipt</summary>
      {!receipt ? <p className="mt-2 text-sm">Checks appear after the cart is loaded from the server.</p> : null}
      <ul className="mt-3 space-y-2 text-sm">
        {receipt?.checks.map((check) => (
          <li key={check.id}>
            <span className={check.status === "passed" ? "text-[#28785A]" : check.status === "failed" ? "text-[#9b2c2c]" : ""}>
              {check.label}: {check.status.replace("_", " ")}
            </span>
            <p>{check.detail}</p>
          </li>
        ))}
      </ul>
    </details>
  );
}

function PreviewCard({
  preview,
  highValueStage,
  busy,
  onConfirm,
  onEdit,
  onCancel,
}: {
  preview: Preview;
  highValueStage: boolean;
  busy: boolean;
  onConfirm: () => void;
  onEdit: () => void;
  onCancel: () => void;
}) {
  return (
    <section className="mt-4 rounded-2xl border border-[#eadfce] bg-white p-4">
      <h2 className="text-xl font-semibold">Order preview</h2>
      <p className="text-sm">
        {preview.restaurant?.name} · {rupees(preview.total)} · Simulated ETA {preview.delivery_eta_minutes ?? "—"} min
      </p>
      <p className="text-sm">
        Delivery to {preview.address?.address}, {preview.address?.city}. This ETA uses the same saved address and travel
        formula as chat recommendations.
      </p>
      <ul className="mt-2 text-sm">
        {preview.items.map((item) => (
          <li key={item.dish_id}>
            {item.quantity} × {item.name} · {rupees(item.line_total)}
          </li>
        ))}
      </ul>
      {preview.requires_additional_confirmation || highValueStage ? (
        <p className="mt-3 rounded-xl bg-[#fff4ee] px-3 py-2 text-sm">
          {preview.high_value_warning ?? "This order is above ₹2,000 and needs a second confirmation."}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="rounded-xl bg-[#E85D24] px-4 py-2 text-white" disabled={busy} onClick={onConfirm}>
          {highValueStage ? "Confirm high-value order" : "Confirm order"}
        </button>
        <button className="rounded-xl border px-4 py-2" onClick={onEdit}>
          Edit cart
        </button>
        <button className="rounded-xl border px-4 py-2" onClick={onCancel}>
          Cancel preview
        </button>
      </div>
    </section>
  );
}

function ToolTracePanel({ tools }: { tools: ToolTrace[] }) {
  return (
    <details className="mt-4 rounded-2xl border border-[#eadfce] bg-white p-4">
      <summary className="cursor-pointer font-semibold">Tool-call trace</summary>
      {tools.length === 0 ? <p className="mt-2 text-sm">No tools have run in this conversation.</p> : null}
      <ul className="mt-3 space-y-3 text-sm">
        {tools.map((tool, index) => (
          <li key={`${tool.name}-${index}`}>
            <p className="font-semibold">
              {tool.name} · {tool.status}
              {tool.duration_ms !== undefined ? ` · ${tool.duration_ms}ms` : ""}
            </p>
            <p>{tool.summary}</p>
            {tool.input_summary ? <p>Input: {tool.input_summary}</p> : null}
            {tool.result_summary ? <p>Result: {tool.result_summary}</p> : null}
            {tool.error ? <p>Error: {tool.error}</p> : null}
          </li>
        ))}
      </ul>
    </details>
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
  return (
    <div className="rounded-2xl border border-[#eadfce] bg-white p-3">
      <p className="text-sm font-semibold">{label}</p>
      <code className="mt-1 block overflow-auto text-xs">{value}</code>
      <button className="mt-2 text-sm underline" onClick={() => void navigator.clipboard.writeText(value)}>
        Copy
      </button>
    </div>
  );
}
