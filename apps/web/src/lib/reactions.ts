// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo } from 'react';
import {
  DEFAULT_REACTION_POLICY,
  quickReactionsFor,
  type ReactionPolicy,
} from '@opensuite/chat-shared';
import { useStore } from './store';

/** The channel's reaction rules (any emoji when the channel isn't loaded). */
export function useReactionPolicy(channelId: string | null | undefined): ReactionPolicy {
  return useStore((s) =>
    channelId
      ? (s.channels[channelId]?.reactions ?? DEFAULT_REACTION_POLICY)
      : DEFAULT_REACTION_POLICY,
  );
}

/** Quick reactions for this person in this channel: personal set, else the org's, within the channel's rules. */
export function useQuickReactions(channelId?: string | null): string[] {
  const org = useStore((s) => s.settings?.quickReactions);
  const personal = useStore((s) => s.me?.preferences.quickReactions);
  const policy = useReactionPolicy(channelId);
  return useMemo(() => quickReactionsFor(org, personal, policy), [org, personal, policy]);
}

/** Whether GIFs should play by themselves. */
export function useAutoplayGifs(): boolean {
  const pref = useStore((s) => s.me?.preferences.autoplayGifs ?? true);
  const reduced =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  return pref && !reduced;
}
