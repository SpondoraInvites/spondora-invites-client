import { QueryClient } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterContextProvider } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Editor } from "@/routes/create.$templateSlug";
import { TEMPLATE_SNAPSHOTS } from "@/data/templates";
import { draftKey } from "@/hooks/use-draft";
import { routeTree } from "@/routeTree.gen";

const snapshot = TEMPLATE_SNAPSHOTS["template5-premium"]!;
const router = createRouter({
  routeTree,
  context: { queryClient: new QueryClient() },
  history: createMemoryHistory(),
});

function renderEditor() {
  return render(
    <RouterContextProvider router={router}>
      <Editor snapshot={snapshot} />
    </RouterContextProvider>,
  );
}

function jsonResponse(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function publishButton() {
  return screen.getByRole("button", { name: "Publish" });
}

/** The Publish button inside the open dialog (the sticky bar's is also called Publish). */
function dialogPublishButton() {
  const dialog = screen.getByRole("dialog");
  return Array.from(dialog.querySelectorAll("button")).find(
    (button) => button.textContent?.trim() === "Publish",
  )!;
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the publish dialog", () => {
  it("enables Publish only when every required field is filled", () => {
    renderEditor();

    expect(publishButton()).toBeEnabled();

    fireEvent.change(screen.getByLabelText("Partner 1 name"), { target: { value: "" } });
    expect(publishButton()).toBeDisabled();
    expect(publishButton()).toHaveAttribute("title", expect.stringContaining("Partner 1 name"));

    fireEvent.change(screen.getByLabelText("Partner 1 name"), { target: { value: "Sumaiya" } });
    expect(publishButton()).toBeEnabled();
  });

  it("counts the Bangla field when the toggle is on and drops it when off", () => {
    renderEditor();

    fireEvent.change(document.getElementById("venueName-bn")!, { target: { value: "" } });
    expect(publishButton()).toBeDisabled();
    expect(publishButton()).toHaveAttribute("title", expect.stringContaining("স্থানের নাম"));

    fireEvent.click(screen.getByRole("switch", { name: "Publish the Bangla version" }));
    expect(publishButton()).toBeEnabled();
  });

  it("prefills the slug from the couple's names and previews the full URL", () => {
    renderEditor();
    fireEvent.click(publishButton());

    const slug = screen.getByLabelText("Site address") as HTMLInputElement;
    expect(slug.value).toBe("ayesha-rahman-imran-karim");
    expect(screen.getByText("https://ayesha-rahman-imran-karim.spondorainvites.com")).toBeVisible();
    expect(
      screen.getByText("Publishing the same name again updates the existing site."),
    ).toBeVisible();

    fireEvent.change(slug, { target: { value: "sumaiya-zayan" } });
    expect(screen.getByText("https://sumaiya-zayan.spondorainvites.com")).toBeVisible();
  });

  it("lowercases the typed address and removes spaces as dashes", () => {
    renderEditor();
    fireEvent.click(publishButton());

    const slug = screen.getByLabelText("Site address") as HTMLInputElement;
    fireEvent.change(slug, { target: { value: "Ashik-weds-israt" } });
    expect(slug).toHaveValue("ashik-weds-israt");
    expect(screen.getByText("https://ashik-weds-israt.spondorainvites.com")).toBeVisible();

    fireEvent.change(slug, { target: { value: "Ashik weds israt" } });
    expect(slug).toHaveValue("ashik-weds-israt");
  });

  it("explains the address format and blocks publishing while it is invalid", () => {
    renderEditor();
    fireEvent.click(publishButton());

    const slug = screen.getByLabelText("Site address");
    fireEvent.change(slug, { target: { value: "Ashik_weds" } });

    expect(screen.getByRole("alert")).toHaveTextContent(/Lowercase letters, numbers and dashes/i);
    expect(slug).toHaveAttribute("aria-invalid", "true");
    expect(dialogPublishButton()).toBeDisabled();
  });

  it("shows the publisher-not-running message when fetch rejects", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))),
    );
    renderEditor();
    fireEvent.click(publishButton());

    fireEvent.click(dialogPublishButton());

    expect(
      await screen.findByText("Publisher not running — start it with `bun publisher/server.ts`"),
    ).toBeVisible();
  });

  it("renders a 400 body message verbatim", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(jsonResponse({ error: "Slug is reserved." }, 400))),
    );
    renderEditor();
    fireEvent.click(publishButton());

    fireEvent.click(dialogPublishButton());

    expect(await screen.findByText("Slug is reserved.")).toBeVisible();
  });

  it("shows Published, the URL, Copy and Open after a publish, and persists the slug", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        jsonResponse({ url: "https://sumaiya-zayan.spondorainvites.com", replaced: false }, 200),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderEditor();
    fireEvent.click(publishButton());

    fireEvent.change(screen.getByLabelText("Site address"), {
      target: { value: "sumaiya-zayan" },
    });
    fireEvent.click(dialogPublishButton());

    expect(await screen.findByText("Published")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "https://sumaiya-zayan.spondorainvites.com" }),
    ).toHaveAttribute("href", "https://sumaiya-zayan.spondorainvites.com");
    expect(screen.getByRole("button", { name: "Copy" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Open" })).toBeVisible();
    await waitFor(
      () => {
        expect(
          JSON.parse(localStorage.getItem(draftKey(snapshot.manifest.slug)) ?? "{}").slug,
        ).toBe("sumaiya-zayan");
      },
      { timeout: 1500 },
    );
  });

  it("says Updated when the slug already existed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          jsonResponse({ url: "https://sumaiya-zayan.spondorainvites.com", replaced: true }, 200),
        ),
      ),
    );
    renderEditor();
    fireEvent.click(publishButton());

    fireEvent.click(dialogPublishButton());

    expect(await screen.findByText("Updated")).toBeVisible();
  });
});
