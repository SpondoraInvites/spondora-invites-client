import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  normaliseSlugInput,
  publishInvite,
  type PublishResult,
  PublishError,
  SLUG_HINT,
  slugProblem,
} from "@/lib/publish";

interface Missing {
  count: number;
  first?: { key: string; label: string } | undefined;
}

interface PublishDialogProps {
  template: string;
  /** The slug derived from the couple's names, used when no slug is saved yet. */
  prefillSlug: string;
  /** The slug saved in the draft, so republishing updates the same site. */
  savedSlug: string | null;
  missing: Missing;
  /** Build the publish body from the editor's current form. */
  getPayload: () => { config: Record<string, unknown>; translations?: Record<string, unknown> };
  onSlugSaved: (slug: string) => void;
}

function disabledReason(missing: Missing): string | undefined {
  if (missing.count === 0) return undefined;
  const first = missing.first?.label ?? "a required field";
  return `Still missing: ${first}`;
}

export function PublishDialog({
  template,
  prefillSlug,
  savedSlug,
  missing,
  getPayload,
  onSlugSaved,
}: PublishDialogProps) {
  const [open, setOpen] = useState(false);
  const [slug, setSlug] = useState(savedSlug ?? prefillSlug);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PublishResult | null>(null);
  const [copied, setCopied] = useState(false);
  const reason = disabledReason(missing);
  const problem = slugProblem(slug);
  const message = problem ?? error;
  const publishBlock = reason ?? problem;

  // Every fresh open starts from the saved slug (or the couple's names) and a clean slate.
  const changeOpen = (next: boolean) => {
    if (next) {
      setSlug(savedSlug ?? prefillSlug);
      setBusy(false);
      setError(null);
      setResult(null);
      setCopied(false);
    }
    setOpen(next);
  };

  const publish = async () => {
    if (busy || missing.count > 0 || problem) return;
    setBusy(true);
    setError(null);
    setResult(null);
    setCopied(false);
    const trimmed = slug.trim();
    try {
      const payload = getPayload();
      const next = await publishInvite({ slug: trimmed, template, ...payload });
      setResult(next);
      onSlugSaved(trimmed);
    } catch (caught) {
      setError(
        caught instanceof PublishError
          ? caught.message
          : caught instanceof Error
            ? caught.message
            : String(caught),
      );
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button size="sm" disabled={missing.count > 0} title={reason} aria-label="Publish">
          Publish
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Publish this invitation</DialogTitle>
          <DialogDescription>
            Choose the address your guests will visit. You can change it before publishing.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <Label htmlFor="publish-slug">Site address</Label>
          <Input
            id="publish-slug"
            value={slug}
            onChange={(event) => {
              setSlug(normaliseSlugInput(event.target.value));
              setError(null);
            }}
            disabled={busy || result !== null}
            aria-invalid={message ? true : undefined}
            aria-describedby={message ? "publish-error" : "publish-hint"}
            autoComplete="off"
            spellCheck={false}
          />
          <p id="publish-hint" className="text-xs text-muted-foreground">
            {SLUG_HINT}
          </p>
          {message && (
            <p
              id="publish-error"
              role="alert"
              className="whitespace-pre-line text-sm text-destructive"
            >
              {message}
            </p>
          )}
          <p className="break-all text-sm font-medium text-primary">
            {`https://${slug}.spondorainvites.com`}
          </p>
          <p className="text-xs text-muted-foreground">
            Publishing the same name again updates the existing site.
          </p>
        </div>

        {result ? (
          <div className="space-y-3">
            <p role="status" className="text-sm font-medium text-primary">
              {result.replaced ? "Updated" : "Published"}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={result.url}
                target="_blank"
                rel="noreferrer"
                className="min-w-0 flex-1 break-all text-sm text-primary underline-offset-4 hover:underline"
              >
                {result.url}
              </a>
              <Button type="button" variant="outline" size="sm" onClick={copy}>
                {copied ? "Copied" : "Copy"}
              </Button>
              <Button asChild size="sm">
                <a href={result.url} target="_blank" rel="noreferrer">
                  Open
                </a>
              </Button>
            </div>
          </div>
        ) : (
          <DialogFooter>
            <Button
              type="button"
              onClick={publish}
              disabled={busy || missing.count > 0 || Boolean(problem)}
              title={publishBlock}
            >
              {busy ? "Publishing…" : "Publish"}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
