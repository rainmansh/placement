import type {
  Decision,
  Filter,
  Paywall,
  Platform,
  Project,
  Scalar,
} from "@rain-man/schema";

export type UserContext = {
  userId: string;
  platform: Platform;
  attributes: Record<string, Scalar>;
  entitlements: string[];
};

export type StickyAssignment = {
  campaignId: string;
  audienceId: string;
  paywallId: string;
};

export function evaluatePlacement(
  project: Project,
  placementId: string,
  user: UserContext,
  sticky?: StickyAssignment | null,
): Decision {
  const placement = project.placements.find((item) => item.id === placementId);
  if (!placement) {
    return { type: "skip", reason: `Unknown placement "${placementId}".` };
  }

  const campaign = project.campaigns
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item.status === "live" && item.placementIds.includes(placementId))
    .sort((a, b) => b.item.priority - a.item.priority || a.index - b.index)[0]?.item;
  if (!campaign) {
    return {
      type: "skip",
      reason: `No live campaign includes "${placementId}".`,
    };
  }

  let sawIneligible = false;
  let sawDraft = false;
  for (const audience of campaign.audiences) {
    if (!matchesFilter(audience.filter, user)) continue;

    if (audience.paywallIds.length === 0) {
      return {
        type: "holdout",
        campaignId: campaign.id,
        audienceId: audience.id,
      };
    }

    const eligible = eligiblePaywalls(project, audience.paywallIds, user.platform);
    if (eligible.length === 0) {
      sawIneligible = true;
      if (hasDraftPaywall(project, audience.paywallIds, user.platform)) sawDraft = true;
      continue;
    }

    const stuck =
      sticky?.campaignId === campaign.id && sticky.audienceId === audience.id
        ? eligible.find((item) => item.paywall.id === sticky.paywallId)
        : undefined;
    const picked =
      stuck ??
      eligible[
        pickVariant(
          eligible.length,
          `${user.userId}:${campaign.id}:${audience.id}`,
        )
      ];
    if (!picked) {
      return { type: "skip", reason: "Experiment variant is missing." };
    }

    return {
      type: "present",
      campaignId: campaign.id,
      audienceId: audience.id,
      paywall: picked.paywall,
      ...(audience.paywallIds.length > 1 ? { variantIndex: picked.index } : {}),
    };
  }

  if (sawDraft) {
    return {
      type: "skip",
      reason: `No ready paywall for "${placementId}" on ${user.platform}.`,
    };
  }

  if (sawIneligible) {
    return {
      type: "skip",
      reason: `No paywall for "${placementId}" on ${user.platform}.`,
    };
  }

  return {
    type: "skip",
    reason: `No audience matched "${placementId}" on ${user.platform}.`,
  };
}

export function matchesFilter(filter: Filter, user: UserContext): boolean {
  switch (filter.type) {
    case "always":
      return true;
    case "platform":
      return user.platform === filter.platform;
    case "attribute":
      return compareAttribute(
        user.attributes[filter.key],
        filter.op,
        filter.value,
      );
    case "entitlement": {
      const active = user.entitlements.includes(filter.entitlementId);
      return filter.state === "active" ? active : !active;
    }
    case "and":
      return filter.filters.every((item) => matchesFilter(item, user));
    case "or":
      return filter.filters.some((item) => matchesFilter(item, user));
    case "not":
      return !matchesFilter(filter.filter, user);
    default: {
      const unreachable: never = filter;
      return unreachable;
    }
  }
}

function compareAttribute(
  actual: Scalar | undefined,
  op: "eq" | "neq" | "gt" | "lt",
  expected: Scalar,
): boolean {
  if (op === "eq") return actual === expected;
  if (op === "neq") return actual !== expected;
  if (typeof actual !== "number" || typeof expected !== "number") return false;
  if (op === "gt") return actual > expected;
  return actual < expected;
}

function hasDraftPaywall(project: Project, paywallIds: string[], platform: Platform) {
  return paywallIds.some((paywallId) => {
    const paywall = project.paywalls.find((item) => item.id === paywallId);
    return Boolean(paywall?.platforms.includes(platform) && paywall.status !== "ready");
  });
}

function eligiblePaywalls(
  project: Project,
  paywallIds: string[],
  platform: Platform,
) {
  const eligible: { paywall: Paywall; index: number }[] = [];
  for (const [index, paywallId] of paywallIds.entries()) {
    const paywall = project.paywalls.find((item) => item.id === paywallId);
    if (!paywall || paywall.status !== "ready" || !paywall.platforms.includes(platform)) continue;
    eligible.push({ paywall, index });
  }
  return eligible;
}

function pickVariant(count: number, seed: string): number {
  if (count <= 1) return 0;
  return hashString(seed) % count;
}

function hashString(input: string): number {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}
