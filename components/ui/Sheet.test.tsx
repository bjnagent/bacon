// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { Sheet } from "./Sheet";

afterEach(cleanup);

const Two = ({ add, search }: { add: boolean; search: boolean }) => (
  <>
    <button>Add</button>
    <Sheet open={add} onClose={() => {}} title="Add a name"><input aria-label="Name" /></Sheet>
    <Sheet open={search} onClose={() => {}} title="Search"><input aria-label="Find" /></Sheet>
  </>
);
const settle = () => act(async () => { await new Promise((r) => requestAnimationFrame(r)); });

it("leaves focus alone when a sheet closes underneath another, and returns it when the top one closes", async () => {
  const { rerender } = render(<Two add={false} search={false} />);
  screen.getByText("Add").focus();
  rerender(<Two add search={false} />);
  await settle();
  rerender(<Two add search />);
  await settle();
  expect(document.activeElement).toBe(screen.getByLabelText("Find"));
  rerender(<Two add={false} search />);
  expect(document.activeElement).toBe(screen.getByLabelText("Find"));

  rerender(<Two add={false} search={false} />);
  screen.getByText("Add").focus();
  rerender(<Two add={false} search />);
  await settle();
  rerender(<Two add={false} search={false} />);
  expect(document.activeElement).toBe(screen.getByText("Add"));
});
