/**
 * 싫어하는 재료·빼고 싶은 재료가 이름에 들어 있는지 본다 (메뉴 추천을 거를 때).
 * 한 글자("파", "무")는 다른 재료 이름의 일부일 때가 많아(양파·파프리카, 무화과) 이름이 정확히 같을 때만 본다.
 */
import { provisionalKey } from "./keys";
import { canonName } from "./matching";

export type WordHit = { word: string; ingredient: string };

/** 같은 재료를 부르는 다른 말을 한 가지로 ("달걀"을 싫어하면 "계란말이"도) */
const oneName = (s: string) => s.replace(/계란/g, "달걀").replace(/쇠고기/g, "소고기").replace(/돈육/g, "돼지고기");

export function findDislikes(ingredients: { name: string }[], dislikes: readonly string[]): WordHit[] {
  const hits: WordHit[] = [];
  for (const raw of dislikes) {
    const d = oneName(provisionalKey(raw));
    if (d.length === 0) continue;
    for (const ing of ingredients) {
      const n = oneName(provisionalKey(ing.name));
      const hit = canonName(raw) === canonName(ing.name) || (d.length === 1 ? n === d || n === `대${d}` || n === `생${d}` : n.includes(d));
      if (hit) hits.push({ word: raw.trim(), ingredient: ing.name });
    }
  }
  return hits;
}
