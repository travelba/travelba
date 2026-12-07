import { foldName } from "@/lib/crm/person-match";

export type SurnamePerson = { first_name: string; last_name: string };

function tokensOf(person: SurnamePerson) {
  return `${person.first_name} ${person.last_name}`.trim().split(/\s+/).filter(Boolean);
}

/**
 * Recolle un nom composé coupé au dernier mot (« Louis Cohen » / « Zardi »
 * alors que le voyage dit « Cohen Zardi »). Un passager seul ne change pas.
 * « Lea Nessim » / « Martin » non plus : le suffixe partagé fait au moins deux mots.
 */
export function alignCompoundSurnames<T extends SurnamePerson>(people: T[]): T[] {
  const lists = people.map((person) => tokensOf(person));
  let suffix: string[] | null = null;
  const longest = Math.max(0, ...lists.map((list) => list.length - 1));
  for (let length = longest; length >= 2; length -= 1) {
    const counts = new Map<string, number>();
    for (const list of lists) {
      if (list.length <= length) continue;
      const key = list
        .slice(-length)
        .map((token) => foldName(token))
        .join(" ");
      if (!key) continue;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const shared = [...counts.entries()]
      .filter(([, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length);
    if (!shared.length) continue;
    suffix = shared[0][0].split(" ");
    break;
  }
  if (!suffix) return people;
  const expected = suffix.join(" ");
  return people.map((person, index) => {
    const list = lists[index];
    if (list.length <= suffix.length) return person;
    const tail = list
      .slice(-suffix.length)
      .map((token) => foldName(token))
      .join(" ");
    if (tail !== expected) return person;
    const given = list.slice(0, -suffix.length).join(" ");
    const last = list.slice(-suffix.length).join(" ");
    if (!given || !last) return person;
    if (person.first_name === given && person.last_name === last) return person;
    return { ...person, first_name: given, last_name: last };
  });
}
