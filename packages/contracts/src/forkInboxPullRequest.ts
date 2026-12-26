import type { ForkInboxFacts, ForkInboxLanding } from "./forkInboxFacts.ts";

/** Fork: the pull request an Inbox request is about, and how one ends the request it is about. */

/** The part of the source control registry this needs. Both the server and the clients have one. */
interface ChangeRequestUrls {
  readonly parseChangeRequestUrl: (url: string) => {
    readonly link: { readonly host: string; readonly repository: string; readonly number: number };
  } | null;
  readonly findByPublicHost: (host: string) =>
    | {
        readonly changeRequestUrl: (input: {
          readonly host: string;
          readonly repository: string;
          readonly number: number;
        }) => string | null;
      }
    | undefined;
}

export interface ForkInboxPullRequest {
  readonly url: string;
  /** Its bot named it. Otherwise it is the only one a pull request review links to. */
  readonly named: boolean;
}

const URLS = /https?:\/\/[^\s<>()[\]"'`]+/gi;

export function forkInboxPullRequest(
  question: {
    readonly question: string;
    readonly forkContext?: string | undefined;
    readonly forkFacts?: ForkInboxFacts | undefined;
    readonly forkTask?: boolean | undefined;
    readonly forkSignInInstanceId?: string | undefined;
  },
  category: string,
  urls: ChangeRequestUrls,
): ForkInboxPullRequest | null {
  if (question.forkTask || question.forkSignInInstanceId) return null;
  const named = question.forkFacts?.pullRequest;
  if (named) {
    const { repository, number } = named;
    const host = (named.host ?? "github.com").toLowerCase();
    const url =
      urls.findByPublicHost(host)?.changeRequestUrl({ host, repository, number }) ??
      `https://${host}/${repository}/pull/${number}`;
    return urls.parseChangeRequestUrl(url) ? { url, named: true } : null;
  }
  if (category !== "code") return null;
  const found = new Map<string, string>();
  for (const [match] of `${question.question}\n${question.forkContext ?? ""}`.matchAll(URLS)) {
    const url = match.replace(/[.,;:!?*]+$/, "");
    const link = urls.parseChangeRequestUrl(url)?.link;
    if (!link) continue;
    const key = `${link.host}/${link.repository}#${link.number}`.toLowerCase();
    if (!found.has(key)) found.set(key, url);
  }
  const [url, ...others] = found.values();
  return url && others.length === 0 ? { url, named: false } : null;
}

export interface ForkPullRequestState {
  readonly state: string;
  readonly number: number;
  readonly headSha?: string | undefined;
  readonly mergedAt?: string | null | undefined;
  readonly closedAt?: string | null | undefined;
}

/**
 * Whether the pull request leaves nothing to answer. One a request only links to may have ended
 * before it was asked, as with "Revert #12?", and then it is what the question is about.
 */
export function forkPullRequestEnds(
  { state, mergedAt, closedAt }: ForkPullRequestState,
  request: { readonly named: boolean; readonly askedAt: string },
): boolean {
  if (state !== "merged" && state !== "closed") return false;
  const endedAt = Date.parse((state === "merged" ? mergedAt : closedAt) ?? "");
  return request.named || endedAt >= Date.parse(request.askedAt);
}

/** The answer a request closes with once its pull request ended. Its bot reads it. */
export const forkPullRequestEnding = ({ state, number, headSha }: ForkPullRequestState) =>
  state === "merged"
    ? `Merged #${number}${headSha ? ` at ${headSha.slice(0, 7)}` : ""}. It is done, so do not merge it or ask about it again. Carry on with what waited on it.`
    : `Closed #${number} without merging. Do not merge it or ask about it again.`;

/** What its bot reads when the user approved one version. The pin is all a landing command takes. */
export const forkLandingApproval = ({ number, headSha }: ForkInboxLanding) =>
  `Approved ${number}@${headSha} to land. T3 merged nothing. Land that pin once, with your own landing command. If the head has moved, do not land it. Ask again.`;

const ENDING =
  /^(Merged|Closed) #(\d+)(?: at [0-9a-f]{7}\. It is done, so|\. It is done, so| without merging\.) do not merge it or ask about it again\./i;

export function readForkPullRequestEnding(answer: string | null | undefined) {
  const [, state, number] = ENDING.exec(answer ?? "") ?? [];
  return state
    ? {
        state: state.toLowerCase() === "merged" ? ("merged" as const) : ("closed" as const),
        number: Number(number),
      }
    : null;
}
