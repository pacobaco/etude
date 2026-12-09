import index from "@/public/pieces/index.json";

export type PieceMeta = {
  slug: string;
  instrument: "piano" | "guitar";
  title: string;
  composer: string;
  opus: string;
  year: string;
  level: string;
  hands: string[] | null;
  tempo: number;
  mutopiaId: number;
  license: string;
  typesetter: string;
  edition: string;
  blurb: string;
  timeSig: string;
  beatsPerBar: number;
  beatUnit: number;
  barQuarters: number;
  segments: number;
  bars: number;
  source: string;
  midiFile: string;
};

export type NoteEv = { t: number; d: number; m: number; h: number; v: number };
export type Segment = {
  n: number;
  from: number;
  to: number;
  xml: string;
  length: number;
  barOffset: number;
  notes: NoteEv[];
};
export type PieceData = { meta: PieceMeta; segments: Segment[] };

export const pieces = index as PieceMeta[];

export function getPiece(slug: string): PieceMeta | undefined {
  return pieces.find((p) => p.slug === slug);
}
