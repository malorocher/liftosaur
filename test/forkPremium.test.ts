import "mocha";
import { expect } from "chai";
import { ISubscription } from "../src/types";
import { SubscriptionPlan_derive } from "../src/utils/subscriptionPlan";
import { Subscriptions_hasPaidSubscription, Subscriptions_hasSubscription } from "../src/utils/subscriptions";

describe("Fork premium", () => {
  const expired: ISubscription = { apple: [], google: [] };
  const trial: ISubscription = {
    apple: [{ vtype: "subscription_receipt", value: "receipt", id: "a", createdAt: 1 }],
    google: [],
  };

  it("unlocks in-app features without a subscription", () => {
    expect(Subscriptions_hasSubscription(expired)).to.equal(true);
  });

  it("still reports the real subscription for server features", () => {
    expect(Subscriptions_hasPaidSubscription(expired)).to.equal(false);
    expect(Subscriptions_hasPaidSubscription({ ...expired, key: "unclaimed" })).to.equal(false);
    expect(Subscriptions_hasPaidSubscription({ ...expired, key: "key" })).to.equal(true);
    expect(Subscriptions_hasPaidSubscription(trial)).to.equal(true);
  });

  it("shows no plan on the account screen without a subscription", () => {
    expect(SubscriptionPlan_derive({ subscription: expired, status: [], isNative: true }).state).to.equal("none");
  });
});
