// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const authAction = vi.fn();
vi.mock("@/app/login/actions", () => ({ authAction: (...a: unknown[]) => authAction(...a) }));

import PasswordSheet from "./PasswordSheet";

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const answer = (status: number, body: unknown) => {
  const f = vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
  vi.stubGlobal("fetch", f);
  return f;
};

beforeEach(() => { authAction.mockReset(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("PasswordSheet", () => {
  it("asks for the current password and sends it with the new one", async () => {
    const f = answer(200, { ok: true });
    const onClose = vi.fn();
    render(<PasswordSheet open email="me@bacon.test" onClose={onClose} />);
    type("New password", "correct horse");
    type("Confirm new password", "correct horse");
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect(screen.getByText("Enter your current password.")).toBeTruthy();
    expect(f).not.toHaveBeenCalled();

    type("Current password", "old password");
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const [, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ current: "old password", password: "correct horse" });
  });

  it("says when the current password is wrong", async () => {
    answer(400, { error: "That isn't your current password.", code: "wrong_password" });
    render(<PasswordSheet open email="me@bacon.test" onClose={vi.fn()} />);
    type("Current password", "nope");
    type("New password", "correct horse");
    type("Confirm new password", "correct horse");
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect(await screen.findByText("That isn't your current password.")).toBeTruthy();
  });

  it("emails a link to someone who never set a password, or forgot it", async () => {
    authAction.mockResolvedValue({ status: "sent" });
    render(<PasswordSheet open email="me@bacon.test" onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Email me a link" }));
    expect(await screen.findByText(/We sent a link to/)).toBeTruthy();
    const form = authAction.mock.calls[0][1] as FormData;
    expect(Object.fromEntries(form)).toEqual({ intent: "reset", email: "me@bacon.test" });
  });

  it("says so when the link couldn't be sent", async () => {
    authAction.mockResolvedValue({ status: "error", message: "Too many attempts in a short time. Wait a minute, then try again." });
    render(<PasswordSheet open email="me@bacon.test" onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Email me a link" }));
    expect(await screen.findByText(/Wait a minute/)).toBeTruthy();
  });
});
