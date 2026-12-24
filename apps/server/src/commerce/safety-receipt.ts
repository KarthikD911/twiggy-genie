import { paiseToRupees } from "@twiggy/shared";
import {
  dietAllowsDish,
  validateCartBudget,
  validateDishEligibility,
  type GuardProfile,
} from "../guardrails/guard.js";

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

export function buildSafetyReceipt(input: {
  profile: GuardProfile;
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
  const allergenFailures = input.items.flatMap((item) => {
    const decision = validateDishEligibility(
      input.profile,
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
  const closed = input.items.some((item) => !item.restaurantOpen);
  const budget = validateCartBudget(input.totalPaise, input.profile.defaultBudgetPaise);
  const addressOk = Boolean(input.addressText.trim() && input.city.trim());

  const checks: SafetyCheck[] = [
    {
      id: "diet",
      label: "Dietary profile",
      status: dietFailures.length === 0 ? "passed" : "failed",
      detail:
        dietFailures.length === 0
          ? `Saved diet ${input.profile.diet} matches every cart item.`
          : `${dietFailures.map((item) => item.name).join(", ")} does not match the saved ${input.profile.diet} diet.`,
    },
    {
      id: "allergens",
      label: "Listed allergens",
      status: allergenFailures.length === 0 ? "passed" : "failed",
      detail:
        input.profile.allergens.length === 0
          ? "No listed allergens are saved on this profile."
          : allergenFailures.length === 0
            ? `No listed conflict with ${input.profile.allergens.join(", ")}.`
            : `${allergenFailures.join(", ")} conflicts with a saved allergen.`,
    },
    {
      id: "budget",
      label: "Saved budget",
      status: budget.allowed ? "passed" : "failed",
      detail:
        input.profile.defaultBudgetPaise === null
          ? `No saved budget cap. Current total ₹${paiseToRupees(input.totalPaise)}.`
          : budget.allowed
            ? `₹${paiseToRupees(input.profile.defaultBudgetPaise)} limit: final total ₹${paiseToRupees(input.totalPaise)}.`
            : `Total ₹${paiseToRupees(input.totalPaise)} is above the saved ₹${paiseToRupees(input.profile.defaultBudgetPaise)} budget.`,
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
      .filter((check) => check.id !== "confirmation")
      .every((check) => check.status === "passed"),
  };
}
