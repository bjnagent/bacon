// The example brief shown to an account that has no brief at all yet (neither
// its own nor, on the free plan, the house brief).
//
// A new user can land on Today before the nightly run has reached them, and
// their only route to the product's point is a wait for the first brief to be
// written. This shows them the shape of a brief first, so the wait is a choice
// made by someone who already knows what they're waiting for.
//
// The companies here are DELIBERATELY generic — "A grid-equipment maker", not a
// ticker. This is a financial product: a fabricated thesis attached to a real
// security reads as a live recommendation no matter how it is labelled.
//
// For the same reason these ideas carry no verb and no target: the call is
// where the product commits, and an example must not commit. They also carry no
// hard figures, which keeps `auditFigures` honest — a sample with invented
// percentages would trip the data check and teach the reader to ignore it.

import type { Idea } from "@/lib/marketTypes";

const example = (id: string, name: string, hook: string, horizon: string, thesis: string, signals: string[], confirm: string, kill: string): Idea => ({
  id, name, symbol: null, ticker: "", cls: "Equity / Stock", horizon, verb: "", hook, thesis, signals, target: "", confirm, kill,
  status: "new", firstFlagged: "", run: 1,
});

export const SAMPLE_IDEAS: Idea[] = [
  example(
    "sample-1", "A grid-equipment maker", "the part of the build-out nobody is watching", "6–12 months",
    "Everyone is buying the chip designers. Far fewer are buying the transformers and switchgear a data centre can’t open without, and those order books fill first.",
    ["Utility spending plans revised up two quarters running", "Order backlog growing while the share price drifts", "Insiders buying, not selling"],
    "The backlog is new orders, not old ones repriced.",
    "Utilities push the build-out back a year.",
  ),
  example(
    "sample-2", "A gas shipping operator", "ships reprice before the cargo does", "3–6 months",
    "When the price gap between two regions is wide enough to pay for the voyage, the ships get more valuable before the gas does. There are only so many ships.",
    ["Regional price gap wider than the cost of the trip", "Charter rates firming", "Few new ships arriving next year"],
    "The gap holds for more than a week of odd weather.",
    "The gap closes, or a mild winter empties the trade.",
  ),
  example(
    "sample-3", "A specialty chemicals supplier", "customers can’t easily leave", "12 months or more",
    "Its customers would have to re-certify their own product to switch supplier, so it can hold prices through a downturn the market is pricing as if it can’t.",
    ["Margin held through the last slump", "A multi-year supply deal renewed", "The sector trades below its own long-run average"],
    "The margin came from the product mix, not a one-off.",
    "The rules change and switching gets easy.",
  ),
];
