import type { CuratedThemeSourceSeed } from "@/data/curated-seeds/types";
import type { PublishedCuratedSeasonId } from "@/data/curated-season-registry";

export type { CuratedThemeSourceSeed };

export type CuratedThemeSourceOverrideMap = Readonly<
  Record<string, readonly CuratedThemeSourceSeed[]>
>;

export interface CuratedThemeSourceRegistryEntry {
  readonly seasonId: PublishedCuratedSeasonId;
  readonly overrides: CuratedThemeSourceOverrideMap;
}
