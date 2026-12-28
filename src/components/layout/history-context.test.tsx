import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HistoryProvider, useHistory } from "./history-context";

function Probe() {
  const { version, refresh } = useHistory();
  return (
    <button type="button" onClick={refresh}>
      v{version}
    </button>
  );
}

describe("history-context", () => {
  it("refresh 递增 version", async () => {
    render(
      <HistoryProvider>
        <Probe />
      </HistoryProvider>,
    );
    expect(screen.getByRole("button").textContent).toBe("v0");
    await userEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button").textContent).toBe("v1");
  });

  it("provider 外使用抛错", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<Probe />)).toThrow(/HistoryProvider/);
    spy.mockRestore();
  });
});
