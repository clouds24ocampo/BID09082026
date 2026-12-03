import { describe, it, expect } from "vitest";
import { getPowCompletionMessage } from "../../components/vault/templates/POW";

describe("POW completion message", () => {
  it("keeps POW output out of the bidding document vault", () => {
    const withProjectCallback = getPowCompletionMessage("POW", true);
    const withoutProjectCallback = getPowCompletionMessage("POW", false);

    expect(withProjectCallback).toContain(
      "not added to the bidding document vault",
    );
    expect(withoutProjectCallback).toContain(
      "not submitted to the bidding document vault",
    );
  });
});
