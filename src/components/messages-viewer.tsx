"use client";

import { ArrowLeft, Download, ExternalLink, FileText, ImageIcon, LoaderCircle, MessagesSquare, ThumbsDown, ThumbsUp, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Markdown } from "@/components/markdown";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

type ChatType = "INTERNAL" | "EXTERNAL";
type Rating = "THUMBS_UP" | "THUMBS_DOWN";

type Conversation = {
  chatId: string; sessionId: string; chatType: ChatType; preview: string; messageCount: number;
  startedAt: string; lastAt: string; thumbsUp: number; thumbsDown: number;
};
type Stats = { messages: number; conversations: number; feedback: number; positivePercent: number | null };
type Listing = { flow: { id: string; name: string; kind: string }; conversations: Conversation[]; page: number; pages: number; stats: Stats; truncated: boolean };
type Message = {
  id: string; role: "userMessage" | "apiMessage"; content: string; chatType: ChatType; executionId?: string; createdDate: string;
  feedback?: { rating: Rating; content?: string };
  /** What the person attached; only names and sizes are kept. */
  fileUploads?: { type: "file" | "url" | "file:full"; name: string; mime: string; size: number }[];
};
type Filters = { chatType: "" | ChatType; feedback: "" | Rating; from: string; to: string };

const NO_FILTERS: Filters = { chatType: "", feedback: "", from: "", to: "" };
const TYPE_LABELS: Record<string, string> = { all: "All sources", INTERNAL: "Test chat", EXTERNAL: "API and widget" };
const FEEDBACK_LABELS: Record<string, string> = { all: "Any feedback", THUMBS_UP: "Thumbs up", THUMBS_DOWN: "Thumbs down" };

const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const clock = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
const format = (value: string, formatter = when) => { const date = new Date(value); return Number.isNaN(date.getTime()) ? "" : formatter.format(date); };

async function requestJson(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.message || body.error || `Request failed (${response.status})`), { status: response.status });
  return body;
}

function queryString(filters: Filters, page: number): string {
  const params = new URLSearchParams();
  if (filters.chatType) params.set("chatType", filters.chatType);
  if (filters.feedback) params.set("feedback", filters.feedback);
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  if (page > 1) params.set("page", String(page));
  const text = params.toString();
  return text ? `?${text}` : "";
}

export function MessagesViewer({ flowId }: { flowId: string }) {
  const base = `/api/flows/${encodeURIComponent(flowId)}/messages`;
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [page, setPage] = useState(1);
  const [listing, setListing] = useState<Listing | null>(null);
  const [listState, setListState] = useState<"loading" | "ready" | "error" | "signedOut" | "missing">("loading");
  const [listError, setListError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [transcriptError, setTranscriptError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<null | "one" | "all">(null);
  const requestId = useRef(0);
  const transcriptRef = useRef<HTMLElement>(null);
  const transcriptRequest = useRef(0);

  const load = useCallback(async (nextFilters: Filters, nextPage: number) => {
    const id = ++requestId.current;
    setListState((state) => (state === "ready" ? state : "loading"));
    try {
      const result = await requestJson(`${base}${queryString(nextFilters, nextPage)}`, { cache: "no-store" }) as Listing;
      if (id !== requestId.current) return; // a newer filter change won
      setListing(result);
      setListState("ready");
    } catch (cause) {
      if (id !== requestId.current) return;
      const status = (cause as { status?: number }).status;
      if (status === 401) setListState("signedOut");
      else if (status === 404) setListState("missing");
      else { setListError(cause instanceof Error ? cause.message : "Could not load conversations"); setListState("error"); }
    }
  }, [base]);

  useEffect(() => { void load(filters, page); }, [load, filters, page]);

  const openConversation = useCallback(async (chatId: string) => {
    const id = ++transcriptRequest.current;
    setSelected(chatId); setMessages(null); setTranscriptError("");
    try {
      const result = await requestJson(`${base}/${encodeURIComponent(chatId)}`, { cache: "no-store" });
      if (id === transcriptRequest.current) setMessages(result.messages); // ignore a slower earlier pick
    } catch (cause) {
      if (id === transcriptRequest.current) setTranscriptError(cause instanceof Error ? cause.message : "Could not load this conversation");
    }
  }, [base]);

  // On narrow screens the transcript replaces the list, below the filters: bring it into view once it
  // shows, and again when its messages arrive (before that the page may be too short to scroll).
  const transcriptLoaded = messages !== null || Boolean(transcriptError);
  useEffect(() => {
    if (selected && window.matchMedia("(max-width: 767px)").matches) transcriptRef.current?.scrollIntoView({ block: "start" });
  }, [selected, transcriptLoaded]);

  const changeFilter = (patch: Partial<Filters>) => { setFilters((current) => ({ ...current, ...patch })); setPage(1); };
  const filtered = filters.chatType || filters.feedback || filters.from || filters.to;

  const run = async (work: () => Promise<void>) => {
    setBusy(true); setError(""); setNotice("");
    try { await work(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Something went wrong"); } finally { setBusy(false); }
  };

  const exportAll = () => void run(async () => {
    const response = await fetch(`${base}/export`, { cache: "no-store" });
    if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(body.message || body.error || "Could not export"); }
    const fileName = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? "conversations.json";
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url; link.download = fileName; link.click();
    URL.revokeObjectURL(url);
    setNotice("Exported every conversation of this flow.");
  });

  const deleteConfirmed = () => void run(async () => {
    const one = confirm === "one" && selected;
    const result = await requestJson(`${base}${one ? `?chatId=${encodeURIComponent(selected)}` : ""}`, { method: "DELETE" });
    setConfirm(null);
    if (one || confirm === "all") { setSelected(null); setMessages(null); }
    setNotice(`Deleted ${result.deleted} ${result.deleted === 1 ? "message" : "messages"}.`);
    await load(filters, page);
  });

  const selectedSummary = listing?.conversations.find((item) => item.chatId === selected);
  const stats = listing?.stats;

  if (listState === "signedOut" || listState === "missing") {
    return <main className="mx-auto max-w-6xl space-y-6 p-4 text-foreground sm:p-6">
      <Link className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground" href="/workspace/flows"><ArrowLeft aria-hidden="true" className="size-4" /> All flows</Link>
      <section className="rounded-xl border border-dashed p-10 text-center">
        <h1 className="font-semibold">{listState === "signedOut" ? "Sign in to see conversations" : "This flow doesn't exist"}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{listState === "signedOut" ? "Conversations are kept with your workspace." : "It may have been deleted, or it belongs to another workspace."}</p>
        <Link className={cn(buttonVariants(), "mt-4")} href={listState === "signedOut" ? "/" : "/workspace/flows"}>{listState === "signedOut" ? "Go to sign in" : "Back to flows"}</Link>
      </section>
    </main>;
  }

  return <main className="mx-auto max-w-6xl space-y-5 p-4 text-foreground sm:p-6">
    <Link className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground" href="/workspace/flows"><ArrowLeft aria-hidden="true" className="size-4" /> All flows</Link>

    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold">Conversations</h1>
        <p className="truncate text-sm text-muted-foreground">{listing ? <>Every chat with <Link className="font-medium text-foreground hover:text-primary" href={listing.flow.kind === "assistant" ? `/workspace/assistants?id=${encodeURIComponent(flowId)}` : `/?flowId=${encodeURIComponent(flowId)}`}>{listing.flow.name}</Link>, from the test chat, the API and the widget.</> : " "}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy || !stats?.messages} onClick={exportAll} type="button" variant="outline"><Download aria-hidden="true" /> Export JSON</Button>
        <Button className="text-destructive hover:text-destructive" disabled={busy || !stats?.messages || Boolean(filtered)} onClick={() => setConfirm("all")} title={filtered ? "Clear the filters to delete everything" : undefined} type="button" variant="outline"><Trash2 aria-hidden="true" /> Delete all</Button>
      </div>
    </div>

    {error && <p className="flex items-start justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert"><span>{error}</span><Button aria-label="Dismiss error" className="size-6 shrink-0" onClick={() => setError("")} size="icon" type="button" variant="ghost"><X aria-hidden="true" /></Button></p>}
    {notice && <p className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm" role="status">{notice}</p>}

    <dl aria-label="Totals for the current filters" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <StatTile label="Conversations" value={stats ? compact.format(stats.conversations) : undefined} />
      <StatTile label="Messages" value={stats ? compact.format(stats.messages) : undefined} />
      <StatTile label="Ratings" value={stats ? compact.format(stats.feedback) : undefined} />
      <StatTile hint={stats && stats.positivePercent === null ? "No ratings yet" : undefined} label="Rated helpful" value={stats ? (stats.positivePercent === null ? "–" : `${stats.positivePercent}%`) : undefined} />
    </dl>

    <fieldset className="grid gap-3 rounded-xl border p-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_1fr_auto] lg:items-end">
      <legend className="sr-only">Filters</legend>
      <div className="grid gap-1.5">
        <Label htmlFor="filter-type">Source</Label>
        <Select onValueChange={(value) => changeFilter({ chatType: value === "all" ? "" : (String(value) as ChatType) })} value={filters.chatType || "all"}>
          <SelectTrigger className="w-full" id="filter-type"><SelectValue>{(value: string) => TYPE_LABELS[value] ?? value}</SelectValue></SelectTrigger>
          <SelectContent>{Object.entries(TYPE_LABELS).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="filter-feedback">Feedback</Label>
        <Select onValueChange={(value) => changeFilter({ feedback: value === "all" ? "" : (String(value) as Rating) })} value={filters.feedback || "all"}>
          <SelectTrigger className="w-full" id="filter-feedback"><SelectValue>{(value: string) => FEEDBACK_LABELS[value] ?? value}</SelectValue></SelectTrigger>
          <SelectContent>{Object.entries(FEEDBACK_LABELS).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="filter-from">From</Label>
        <Input id="filter-from" max={filters.to || undefined} onChange={(event) => changeFilter({ from: event.target.value })} type="date" value={filters.from} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="filter-to">To</Label>
        <Input id="filter-to" min={filters.from || undefined} onChange={(event) => changeFilter({ to: event.target.value })} type="date" value={filters.to} />
      </div>
      <Button disabled={!filtered} onClick={() => changeFilter(NO_FILTERS)} type="button" variant="ghost">Clear</Button>
    </fieldset>

    {listing?.truncated && <p className="text-xs text-muted-foreground">Showing the newest 5,000 messages. Narrow the dates to see older ones, or export everything.</p>}

    {listState === "error" && <section className="rounded-xl border border-destructive/30 p-8 text-center" role="alert">
      <h2 className="font-semibold">Conversations did not load</h2>
      <p className="mt-1 text-sm text-muted-foreground">{listError}</p>
      <Button className="mt-4" onClick={() => void load(filters, page)} type="button" variant="outline">Try again</Button>
    </section>}

    {listState === "loading" && <div aria-busy="true" aria-label="Loading conversations" className="grid gap-2 md:max-w-[340px]">
      {[0, 1, 2, 3].map((key) => <div className="h-16 animate-pulse rounded-lg border bg-muted/40" key={key} />)}
    </div>}

    {listState === "ready" && listing && listing.conversations.length === 0 && <section className="rounded-xl border border-dashed p-10 text-center">
      <MessagesSquare aria-hidden="true" className="mx-auto size-8 text-muted-foreground" />
      <h2 className="mt-3 font-semibold">{filtered ? "No conversations match these filters" : "No conversations yet"}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{filtered ? "Try a wider date range or another source." : "Chats appear here once someone uses this flow, in the test chat, through the API or in the widget."}</p>
      {filtered && <Button className="mt-4" onClick={() => changeFilter(NO_FILTERS)} type="button" variant="outline">Clear filters</Button>}
    </section>}

    {listState === "ready" && listing && listing.conversations.length > 0 && <div className="grid gap-4 md:grid-cols-[340px_minmax(0,1fr)]">
      <nav aria-label="Conversations" className={cn("min-w-0 space-y-2", selected && "max-md:hidden")}>
        <ul className="grid gap-2">
          {listing.conversations.map((item) => <li key={item.chatId}>
            <button aria-current={selected === item.chatId ? "true" : undefined} className={cn("w-full rounded-lg border p-3 text-left transition-colors hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-ring", selected === item.chatId && "border-primary bg-primary/5")} onClick={() => void openConversation(item.chatId)} type="button">
              <span className="line-clamp-2 text-sm font-medium">{item.preview}</span>
              <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <span>{format(item.lastAt)}</span>
                <span aria-hidden="true">·</span>
                <span>{item.messageCount} {item.messageCount === 1 ? "message" : "messages"}</span>
                <Badge className="h-4 px-1.5 text-[10px]" variant="secondary">{item.chatType === "INTERNAL" ? "Test chat" : "API / widget"}</Badge>
                {item.thumbsUp > 0 && <span className="inline-flex items-center gap-0.5"><ThumbsUp aria-hidden="true" className="size-3" /><span className="sr-only">Thumbs up:</span>{item.thumbsUp}</span>}
                {item.thumbsDown > 0 && <span className="inline-flex items-center gap-0.5"><ThumbsDown aria-hidden="true" className="size-3" /><span className="sr-only">Thumbs down:</span>{item.thumbsDown}</span>}
              </span>
            </button>
          </li>)}
        </ul>
        {listing.pages > 1 && <div className="flex items-center justify-between gap-2 pt-1 text-sm">
          <Button disabled={listing.page <= 1} onClick={() => setPage(listing.page - 1)} size="sm" type="button" variant="outline">Newer</Button>
          <span className="text-muted-foreground">Page {listing.page} of {listing.pages}</span>
          <Button disabled={listing.page >= listing.pages} onClick={() => setPage(listing.page + 1)} size="sm" type="button" variant="outline">Older</Button>
        </div>}
      </nav>

      <section aria-label="Transcript" ref={transcriptRef} className={cn("min-w-0 rounded-xl border", !selected && "max-md:hidden")}>
        {!selected && <div className="grid h-full min-h-60 place-items-center p-8 text-center text-sm text-muted-foreground">Pick a conversation to read it.</div>}
        {selected && <>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <Button aria-label="Back to the list" className="md:hidden" onClick={() => { setSelected(null); setMessages(null); }} size="icon-sm" type="button" variant="ghost"><ArrowLeft aria-hidden="true" /></Button>
              <div className="min-w-0">
                <h2 className="truncate text-sm font-semibold">{selectedSummary?.preview ?? "Conversation"}</h2>
                <p className="truncate font-mono text-[11px] text-muted-foreground" title={selected}>ID {selected.slice(0, 12)}{selectedSummary && selectedSummary.sessionId !== selected ? ` · session ${selectedSummary.sessionId.slice(0, 12)}` : ""}</p>
              </div>
            </div>
            <Button className="text-destructive hover:text-destructive" disabled={busy} onClick={() => setConfirm("one")} size="sm" type="button" variant="ghost"><Trash2 aria-hidden="true" /> Delete</Button>
          </div>
          <div className="grid gap-4 p-4">
            {transcriptError && <p className="text-sm text-destructive" role="alert">{transcriptError}</p>}
            {!messages && !transcriptError && <div aria-busy="true" aria-label="Loading conversation" className="grid place-items-center py-10"><LoaderCircle aria-hidden="true" className="size-5 animate-spin text-muted-foreground" /></div>}
            {messages?.map((message) => <TranscriptMessage key={message.id} message={message} />)}
          </div>
        </>}
      </section>
    </div>}

    <Dialog onOpenChange={(open) => { if (!open) setConfirm(null); }} open={confirm !== null}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{confirm === "all" ? (listing?.truncated ? "Delete every conversation of this flow?" : `Delete all ${stats?.conversations ?? ""} conversations?`) : "Delete this conversation?"}</DialogTitle>
          <DialogDescription>
            {confirm === "all"
              ? "Every message and rating for this flow is removed, and the flow forgets earlier turns: people who come back start a fresh conversation. Executions are kept. Export first if you need a copy."
              : "Its messages and ratings are removed, and the flow forgets this conversation: if the person comes back, it starts fresh. Its executions are kept."}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button onClick={() => setConfirm(null)} type="button" variant="outline">Keep</Button>
          <Button disabled={busy} onClick={deleteConfirmed} type="button" variant="destructive">{busy ? "Deleting…" : confirm === "all" ? "Delete all" : "Delete conversation"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </main>;
}

function StatTile({ label, value, hint }: { label: string; value?: string; hint?: string }) {
  return <div className="rounded-xl border bg-card p-3">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="mt-1 text-2xl font-semibold tabular-nums">{value ?? <span aria-label="Loading" className="inline-block h-7 w-12 animate-pulse rounded bg-muted" />}</dd>
    {hint && <dd className="text-xs text-muted-foreground">{hint}</dd>}
  </div>;
}

function TranscriptMessage({ message }: { message: Message }) {
  const user = message.role === "userMessage";
  return <article aria-label={user ? "Question" : "Answer"} className={cn("grid max-w-[88%] gap-1", user ? "justify-self-end justify-items-end" : "justify-self-start")}>
    <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
      <span>{user ? "Person" : "Agent"}</span>
      <time dateTime={message.createdDate}>{format(message.createdDate, clock)}</time>
    </div>
    {message.fileUploads && message.fileUploads.length > 0 && <ul aria-label="Attached" className="flex flex-wrap justify-end gap-1.5">
      {message.fileUploads.map((item, index) => <li className="inline-flex items-center gap-1.5 rounded-lg border bg-card px-2 py-1 text-xs" key={`${item.name}-${index}`}>
        {item.type === "file:full" ? <FileText aria-hidden="true" className="size-3.5 text-muted-foreground" /> : <ImageIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />}
        <span className="max-w-48 truncate" title={item.name}>{item.name}</span>
        {item.size > 0 && <span className="text-muted-foreground">{item.size < 1024 * 1024 ? `${Math.max(1, Math.round(item.size / 1024))} KB` : `${(item.size / 1024 / 1024).toFixed(1)} MB`}</span>}
      </li>)}
    </ul>}
    <div className={cn("min-w-0 rounded-xl border px-3 py-2 text-sm leading-relaxed wrap-break-word", user ? "rounded-tr-sm border-primary bg-primary text-primary-foreground whitespace-pre-wrap" : "rounded-tl-sm bg-muted/50")}>
      {user ? message.content : <Markdown text={message.content} />}
    </div>
    {!user && (message.feedback || message.executionId) && <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {message.feedback && <span className="inline-flex items-center gap-1">
        {message.feedback.rating === "THUMBS_UP" ? <ThumbsUp aria-hidden="true" className="size-3.5" /> : <ThumbsDown aria-hidden="true" className="size-3.5" />}
        <span>{message.feedback.rating === "THUMBS_UP" ? "Helpful" : "Not helpful"}{message.feedback.content ? `: “${message.feedback.content}”` : ""}</span>
      </span>}
      {message.executionId && <Link className="inline-flex items-center gap-1 text-primary hover:underline" href={`/workspace/executions?id=${encodeURIComponent(message.executionId)}`}>Execution <ExternalLink aria-hidden="true" className="size-3" /></Link>}
    </div>}
  </article>;
}
