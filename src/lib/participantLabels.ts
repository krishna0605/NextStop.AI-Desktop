const PARTICIPANT_GRADIENTS = [
  'from-blue-500 to-cyan-500',
  'from-emerald-500 to-teal-500',
  'from-rose-500 to-red-500',
  'from-amber-500 to-orange-500',
  'from-violet-500 to-fuchsia-500',
  'from-sky-500 to-indigo-500',
];

const PARTICIPANT_BADGES = [
  'bg-blue-500/15 text-blue-200 border-blue-500/20',
  'bg-emerald-500/15 text-emerald-200 border-emerald-500/20',
  'bg-rose-500/15 text-rose-200 border-rose-500/20',
  'bg-amber-500/15 text-amber-200 border-amber-500/20',
  'bg-violet-500/15 text-violet-200 border-violet-500/20',
  'bg-sky-500/15 text-sky-200 border-sky-500/20',
];

export interface ParticipantVisual {
  rawSpeakerId: string;
  label: string;
  index: number;
  gradient: string;
  badgeClassName: string;
}

function getUniqueSpeakerIds(speakerIds: string[]) {
  const ordered: string[] = [];
  for (const speakerId of speakerIds) {
    if (!speakerId) {
      continue;
    }

    if (!ordered.includes(speakerId)) {
      ordered.push(speakerId);
    }
  }

  return ordered;
}

export function buildParticipantVisuals(speakerIds: string[]): ParticipantVisual[] {
  return getUniqueSpeakerIds(speakerIds).map((speakerId, index) => ({
    rawSpeakerId: speakerId,
    label: `Person ${index + 1}`,
    index,
    gradient: PARTICIPANT_GRADIENTS[index % PARTICIPANT_GRADIENTS.length],
    badgeClassName: PARTICIPANT_BADGES[index % PARTICIPANT_BADGES.length],
  }));
}

export function buildParticipantVisualMap(speakerIds: string[]) {
  return Object.fromEntries(
    buildParticipantVisuals(speakerIds).map((participant) => [
      participant.rawSpeakerId,
      participant,
    ]),
  ) as Record<string, ParticipantVisual>;
}

export function getParticipantLabel(rawSpeakerId: string, speakerIds: string[]) {
  return buildParticipantVisualMap(speakerIds)[rawSpeakerId]?.label ?? 'Person';
}
