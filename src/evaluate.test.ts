import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { defineProject } from "@rain-man/schema";
import { evaluatePlacement } from "./index.ts";

const project = defineProject({
  id: "caffeine",
  name: "Caffeine",
  entitlements: [{ id: "pro", name: "Pro" }],
  products: [
    {
      id: "pro",
      name: "Pro",
      entitlements: [{ entitlementId: "pro" }],
      prices: [
        { id: "pro_annual", amount: 2999, currency: "USD", type: "recurring", interval: "year" },
        { id: "pro_monthly", amount: 499, currency: "USD", type: "recurring", interval: "month" },
      ],
    },
  ],
  placements: [
    { id: "caffeine_limit", description: "Free limit reached." },
  ],
  offerings: [
    { id: "annual", name: "Annual", priceIds: ["pro_annual"] },
    { id: "monthly", name: "Monthly", priceIds: ["pro_monthly"] },
  ],
  paywalls: [
    {
      id: "annual-hero",
      name: "Annual hero",
      status: "ready",
      platforms: ["web", "ios", "android"],
      offeringId: "annual",
      html: '<button data-rainman-price="pro_annual">Continue</button>',
      tokens: {
        color: {
          background: "#000",
          foreground: "#fff",
          accent: "#fff",
          accentForeground: "#000",
          muted: "#111",
          mutedForeground: "#aaa",
          border: "#222",
        },
        radius: 16,
        font: { headline: 28, body: 15 },
      },
    },
    {
      id: "ios-only",
      name: "iOS only",
      status: "ready",
      platforms: ["ios"],
      offeringId: "monthly",
      html: '<button data-rainman-price="pro_monthly">Continue</button>',
      tokens: {
        color: {
          background: "#000",
          foreground: "#fff",
          accent: "#fff",
          accentForeground: "#000",
          muted: "#111",
          mutedForeground: "#aaa",
          border: "#222",
        },
        radius: 16,
        font: { headline: 28, body: 15 },
      },
    },
  ],
  campaigns: [
    {
      id: "feature-gate",
      name: "Feature gate",
      status: "live",
      placementIds: ["caffeine_limit"],
      audiences: [
        {
          id: "subscribers",
          name: "Subscribers",
          filter: {
            type: "entitlement",
            entitlementId: "pro",
            state: "active",
          },
          paywallIds: [],
        },
        {
          id: "ios-test",
          name: "iOS test",
          filter: { type: "platform", platform: "ios" },
          paywallIds: ["annual-hero", "ios-only"],
        },
        {
          id: "everyone-else",
          name: "Everyone else",
          filter: { type: "always" },
          paywallIds: ["annual-hero"],
        },
      ],
    },
  ],
});

const baseUser = {
  userId: "user_1",
  platform: "web" as const,
  attributes: {},
  entitlements: [] as string[],
};

describe("evaluatePlacement", () => {
  it("presents the paywall for a free user", () => {
    const decision = evaluatePlacement(project, "caffeine_limit", baseUser);
    assert.equal(decision.type, "present");
    if (decision.type === "present") {
      assert.equal(decision.paywall.id, "annual-hero");
      assert.equal(decision.audienceId, "everyone-else");
    }
  });

  it("holds out users who already have the entitlement", () => {
    const decision = evaluatePlacement(project, "caffeine_limit", {
      ...baseUser,
      entitlements: ["pro"],
    });
    assert.deepEqual(decision, {
      type: "holdout",
      campaignId: "feature-gate",
      audienceId: "subscribers",
    });
  });

  it("keeps an experiment assignment stable for the same user", () => {
    const user = { ...baseUser, platform: "ios" as const, userId: "user_9" };
    const first = evaluatePlacement(project, "caffeine_limit", user);
    const second = evaluatePlacement(project, "caffeine_limit", user);
    assert.equal(first.type, "present");
    assert.equal(second.type, "present");
    if (first.type === "present" && second.type === "present") {
      assert.equal(first.paywall.id, second.paywall.id);
      assert.equal(first.variantIndex, second.variantIndex);
    }
  });

  it("keeps a web user on the web variant of a mixed experiment", () => {
    const mixed = defineProject({
      ...project,
      campaigns: [
        {
          id: "mixed",
          name: "Mixed",
          status: "live",
          placementIds: ["caffeine_limit"],
          audiences: [
            {
              id: "all",
              name: "All",
              filter: { type: "always" },
              paywallIds: ["ios-only", "annual-hero"],
            },
          ],
        },
      ],
    });
    for (const userId of ["a", "b", "user_1", "user_9", "web"]) {
      const decision = evaluatePlacement(mixed, "caffeine_limit", {
        ...baseUser,
        userId,
        platform: "web",
      });
      assert.equal(decision.type, "present");
      if (decision.type !== "present") continue;
      assert.equal(decision.audienceId, "all");
      assert.equal(decision.paywall.id, "annual-hero");
      assert.equal(decision.variantIndex, 1);
    }
  });

  it("uses the next audience when this one has no paywall for the platform", () => {
    const decision = evaluatePlacement(
      defineProject({
        ...project,
        campaigns: [
          {
            id: "fallback",
            name: "Fallback",
            status: "live",
            placementIds: ["caffeine_limit"],
            audiences: [
              {
                id: "ios",
                name: "iOS",
                filter: { type: "always" },
                paywallIds: ["ios-only"],
              },
              {
                id: "web",
                name: "Web",
                filter: { type: "always" },
                paywallIds: ["annual-hero"],
              },
            ],
          },
        ],
      }),
      "caffeine_limit",
      baseUser,
    );
    assert.equal(decision.type, "present");
    if (decision.type === "present") {
      assert.equal(decision.audienceId, "web");
      assert.equal(decision.paywall.id, "annual-hero");
    }
  });

  it("skips when no paywall fits the platform", () => {
    const decision = evaluatePlacement(
      defineProject({
        ...project,
        campaigns: [
          {
            id: "ios-campaign",
            name: "iOS",
            status: "live",
            placementIds: ["caffeine_limit"],
            audiences: [
              {
                id: "ios",
                name: "iOS",
                filter: { type: "always" },
                paywallIds: ["ios-only"],
              },
            ],
          },
        ],
      }),
      "caffeine_limit",
      baseUser,
    );
    assert.deepEqual(decision, {
      type: "skip",
      reason: 'No paywall for "caffeine_limit" on web.',
    });
  });

  it("presents a ready paywall with no HTML", () => {
    const missingHtml = defineProject({
      ...project,
      paywalls: project.paywalls.map((paywall) =>
        paywall.id === "annual-hero" ? { ...paywall, html: undefined } : paywall,
      ),
      campaigns: [
        {
          id: "empty",
          name: "Empty",
          status: "live",
          placementIds: ["caffeine_limit"],
          audiences: [
            {
              id: "all",
              name: "All",
              filter: { type: "always" },
              paywallIds: ["annual-hero"],
            },
          ],
        },
      ],
    });
    const decision = evaluatePlacement(missingHtml, "caffeine_limit", baseUser);
    assert.equal(decision.type, "present");
    if (decision.type === "present") {
      assert.equal(decision.paywall.id, "annual-hero");
      assert.equal(decision.paywall.html, undefined);
      assert.equal(decision.paywall.offeringId, "annual");
    }
  });

  it("does not present a draft paywall", () => {
    const draft = defineProject({
      ...project,
      paywalls: project.paywalls.map((paywall) =>
        paywall.id === "annual-hero" ? { ...paywall, status: "draft" as const } : paywall,
      ),
    });
    assert.deepEqual(evaluatePlacement(draft, "caffeine_limit", baseUser), {
      type: "skip",
      reason: 'No ready paywall for "caffeine_limit" on web.',
    });
  });

  it("runs the live campaign with the highest priority", () => {
    const ranked = defineProject({
      ...project,
      campaigns: [
        ...project.campaigns,
        {
          id: "later",
          name: "Later",
          status: "live",
          priority: 10,
          placementIds: ["caffeine_limit"],
          audiences: [
            {
              id: "all",
              name: "All",
              filter: { type: "always" },
              paywallIds: ["ios-only"],
            },
          ],
        },
      ],
    });
    const decision = evaluatePlacement(ranked, "caffeine_limit", { ...baseUser, platform: "ios" });
    assert.equal(decision.type, "present");
    if (decision.type === "present") assert.equal(decision.campaignId, "later");
  });

  it("keeps an experiment on the assigned paywall when the list is reordered", () => {
    const experiment = defineProject({
      ...project,
      paywalls: project.paywalls.map((paywall) =>
        paywall.id === "ios-only" ? { ...paywall, platforms: ["web", "ios", "android"] as const } : paywall,
      ),
      campaigns: [
        {
          id: "experiment",
          name: "Experiment",
          status: "live",
          placementIds: ["caffeine_limit"],
          audiences: [
            {
              id: "all",
              name: "All",
              filter: { type: "always" },
              paywallIds: ["annual-hero", "ios-only"],
            },
          ],
        },
      ],
    });
    const sticky = { campaignId: "experiment", audienceId: "all", paywallId: "ios-only" };
    const decision = evaluatePlacement(experiment, "caffeine_limit", baseUser, sticky);
    assert.equal(decision.type, "present");
    if (decision.type === "present") assert.equal(decision.paywall.id, "ios-only");
    const reordered = defineProject({
      ...experiment,
      campaigns: experiment.campaigns.map((campaign) =>
        campaign.id === "experiment"
          ? {
              ...campaign,
              audiences: campaign.audiences.map((audience) => ({
                ...audience,
                paywallIds: ["ios-only", "annual-hero"],
              })),
            }
          : campaign,
      ),
    });
    const again = evaluatePlacement(reordered, "caffeine_limit", baseUser, sticky);
    assert.equal(again.type, "present");
    if (again.type === "present") assert.equal(again.paywall.id, "ios-only");
  });

  it("skips a placement that has no live campaign", () => {
    const decision = evaluatePlacement(project, "missing_placement", baseUser);
    assert.equal(decision.type, "skip");
  });

});
