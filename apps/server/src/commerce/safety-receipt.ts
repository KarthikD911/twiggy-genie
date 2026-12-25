import { paiseToRupees } from "@twiggy/shared";
import {
  dietAllowsDish,
  validateCartBudget,
  validateDishEligibility,
  type GuardProfile,
} from "../guardrails/guard.js";
import type { CartRequestConstraints } from "./cart-constraints.js";
import { emptyCartRequestConstraints } from "./cart-constraints.js";

export type SafetyCheckStatus = "passed" | "failed" | "not_evaluated" | "awaiting";

export type SafetyCheck = {
  id: string;
  label: string;
  status: SafetyCheckStatus;
  detail: string;
};

export type SafetyReceipt = {
  checks: SafetyCheck[];
  all_required_passed: boolean;
};

export type SafetyReceiptItem = {
  dishId: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  allergens: string[];
  pricePaise: number;
  restaurantId: string;
  restaurantOpen: boolean;
};

function allergenConflicts(profile: GuardProfile, items: SafetyReceiptItem[]): string[] {
  return items.flatMap((item) => {
    const decision = validateDishEligibility(
      profile,
      { id: item.restaurantId, isOpen: true },
      {
        id: item.dishId,
        vegType: item.vegType,
        jainFriendly: item.jainFriendly,
        allergens: item.allergens,
        pricePaise: item.pricePaise,
      },
    );
    return decision.code === "ALLERGEN_CONFLICT" ? [item.name] : [];
  });
}

export function buildSafetyReceipt(input: {
  profile: GuardProfile;
  requestConstraints?: CartRequestConstraints;
  items: SafetyReceiptItem[];
  totalPaise: number;
  deliveryEtaMinutes: number | null;
  addressText: string;
  city: string;
  confirmation: SafetyCheckStatus;
  confirmationDetail: string;
}): SafetyReceipt {
  if (input.items.length === 0) {
    return {
      checks: [
        {
          id: "cart",
          label: "Cart contents",
          status: "not_evaluated",
          detail: "Add an item before checkout checks can run.",
        },
      ],
      all_required_passed: false,
    };
  }

  const request = input.requestConstraints ?? emptyCartRequestConstraints();
  const dietFailures = input.items.filter(
    (item) =>
      !dietAllowsDish(input.profile.diet, {
        id: item.dishId,
        vegType: item.vegType,
        jainFriendly: item.jainFriendly,
        allergens: item.allergens,
        pricePaise: item.pricePaise,
      }),
  );
  const savedAllergenFailures = allergenConflicts(input.profile, input.items);
  const requestAllergenProfile: GuardProfile = {
    diet: input.profile.diet,
    allergens: request.requestExcludeAllergens,
    defaultBudgetPaise: input.profile.defaultBudgetPaise,
  };
  const requestAllergenFailures = allergenConflicts(requestAllergenProfile, input.items);
  const requestDietFailures =
    request.requestDiet === null
      ? []
      : input.items.filter(
          (item) =>
            !dietAllowsDish(request.requestDiet as GuardProfile["diet"], {
              id: item.dishId,
              vegType: item.vegType,
              jainFriendly: item.jainFriendly,
              allergens: item.allergens,
              pricePaise: item.pricePaise,
            }),
        );
  const closed = input.items.some((item) => !item.restaurantOpen);
  const savedBudget = validateCartBudget(input.totalPaise, input.profile.defaultBudgetPaise);
  const requestBudget = validateCartBudget(input.totalPaise, request.requestBudgetPaise);
  const addressOk = Boolean(input.addressText.trim() && input.city.trim());

  const checks: SafetyCheck[] = [
    {
      id: "diet",
      label: "Saved dietary profile",
      status: dietFailures.length === 0 ? "passed" : "failed",
      detail:
        dietFailures.length === 0
          ? `Saved diet ${input.profile.diet} matches every cart item.`
          : `${dietFailures.map((item) => item.name).join(", ")} does not match the saved ${input.profile.diet} diet.`,
    },
    {
      id: "request_diet",
      label: "Request diet restriction",
      status:
        request.requestDiet === null ? "not_evaluated" : requestDietFailures.length === 0 ? "passed" : "failed",
      detail:
        request.requestDiet === null
          ? "No temporary request diet restriction is active."
          : requestDietFailures.length === 0
            ? `Active request diet ${request.requestDiet} matches every cart item.`
            : `${requestDietFailures.map((item) => item.name).join(", ")} does not match the active request diet ${request.requestDiet}.`,
    },
    {
      id: "allergens",
      label: "Saved listed allergens",
      status:
        input.profile.allergens.length === 0
          ? "not_evaluated"
          : savedAllergenFailures.length === 0
            ? "passed"
            : "failed",
      detail:
        input.profile.allergens.length === 0
          ? "No listed allergens are saved on this profile. This saved-profile check does not evaluate chat allergen restrictions."
          : savedAllergenFailures.length === 0
            ? `No listed conflict with saved allergens ${input.profile.allergens.join(", ")}.`
            : `${savedAllergenFailures.join(", ")} conflicts with a saved allergen.`,
    },
    {
      id: "request_allergens",
      label: "Request allergen restrictions",
      status:
        request.requestExcludeAllergens.length === 0
          ? "not_evaluated"
          : requestAllergenFailures.length === 0
            ? "passed"
            : "failed",
      detail:
        request.requestExcludeAllergens.length === 0
          ? "No temporary request allergen restriction is active."
          : requestAllergenFailures.length === 0
            ? `No listed conflict with the active request exclusions ${request.requestExcludeAllergens.join(", ")}.`
            : `${requestAllergenFailures.join(", ")} conflicts with an active request allergen restriction.`,
    },
    {
      id: "budget",
      label: "Saved budget",
      status: input.profile.defaultBudgetPaise === null ? "not_evaluated" : savedBudget.allowed ? "passed" : "failed",
      detail:
        input.profile.defaultBudgetPaise === null
          ? `No saved budget cap. Current total ₹${paiseToRupees(input.totalPaise)}.`
          : savedBudget.allowed
            ? `Saved ₹${paiseToRupees(input.profile.defaultBudgetPaise)} limit: final total ₹${paiseToRupees(input.totalPaise)}.`
            : `Total ₹${paiseToRupees(input.totalPaise)} is above the saved ₹${paiseToRupees(input.profile.defaultBudgetPaise)} budget.`,
    },
    {
      id: "request_budget",
      label: "Request budget",
      status:
        request.requestBudgetPaise === null ? "not_evaluated" : requestBudget.allowed ? "passed" : "failed",
      detail:
        request.requestBudgetPaise === null
          ? "No temporary request budget is active."
          : requestBudget.allowed
            ? `Active request ₹${paiseToRupees(request.requestBudgetPaise)} limit: final total ₹${paiseToRupees(input.totalPaise)}.`
            : `Total ₹${paiseToRupees(input.totalPaise)} is above the active request ₹${paiseToRupees(request.requestBudgetPaise)} budget.`,
    },
    {
      id: "eta",
      label: "Delivery estimate",
      status: input.deliveryEtaMinutes === null ? "not_evaluated" : "passed",
      detail:
        input.deliveryEtaMinutes === null
          ? "A delivery estimate is not available until the cart has items."
          : `Simulated estimate: ${input.deliveryEtaMinutes} minutes from preparation time and the documented travel formula. This is not a live traffic estimate.`,
    },
    {
      id: "restaurant",
      label: "Restaurant availability",
      status: closed ? "failed" : "passed",
      detail: closed ? "The restaurant is closed." : "The restaurant is open.",
    },
    {
      id: "address",
      label: "Delivery address",
      status: addressOk ? "passed" : "failed",
      detail: addressOk ? `${input.addressText}, ${input.city}` : "A delivery address is required before checkout.",
    },
    {
      id: "confirmation",
      label: "Customer confirmation",
      status: input.confirmation,
      detail: input.confirmationDetail,
    },
  ];

  return {
    checks,
    all_required_passed: checks
      .filter((check) => check.id !== "confirmation" && check.status !== "not_evaluated")
      .every((check) => check.status === "passed"),
  };
}
