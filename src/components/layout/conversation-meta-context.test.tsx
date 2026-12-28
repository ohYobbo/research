import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  ConversationMetaProvider,
  useConversationMeta,
} from "./conversation-meta-context";

function Probe() {
  const { meta, setMeta } = useConversationMeta();
  return (
    <div>
      <span data-testid="meta">
        {meta ? `${meta.id}:${meta.turn.question}` : "none"}
      </span>
      <button
        type="button"
        onClick={() =>
          setMeta({ id: "c1", turn: { question: "问", answer: "答" } })
        }
      >
        set
      </button>
      <button type="button" onClick={() => setMeta(null)}>
        clear
      </button>
    </div>
  );
}

describe("conversation-meta-context", () => {
  it("setMeta 登记与清除", async () => {
    render(
      <ConversationMetaProvider>
        <Probe />
      </ConversationMetaProvider>,
    );
    expect(screen.getByTestId("meta").textContent).toBe("none");
    await userEvent.click(screen.getByText("set"));
    expect(screen.getByTestId("meta").textContent).toBe("c1:问");
    await userEvent.click(screen.getByText("clear"));
    expect(screen.getByTestId("meta").textContent).toBe("none");
  });

  it("provider 外使用抛错", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<Probe />)).toThrow(/ConversationMetaProvider/);
    spy.mockRestore();
  });
});
