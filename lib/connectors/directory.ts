/**
 * Invented people and engagements for the demo organization. Used by the
 * simulated feeds and the demo seed so every source tells one consistent
 * story. None of these are real people or clients.
 */
export interface DirectoryPerson {
  name: string;
  email: string;
  department: string;
}

export const DIRECTORY: DirectoryPerson[] = [
  { name: "Priya Shah", email: "priya.shah@northwind.example", department: "Technology" },
  { name: "Marcus Lee", email: "marcus.lee@northwind.example", department: "Risk" },
  { name: "Elena Rossi", email: "elena.rossi@northwind.example", department: "Internal Audit" },
  { name: "Sam Okafor", email: "sam.okafor@northwind.example", department: "Advisory" },
  { name: "Hannah Brooks", email: "hannah.brooks@northwind.example", department: "Audit" },
  { name: "Tomás Herrera", email: "tomas.herrera@northwind.example", department: "Tax" },
  { name: "Aiko Tanaka", email: "aiko.tanaka@northwind.example", department: "Technology" },
  { name: "Jonas Weber", email: "jonas.weber@northwind.example", department: "Advisory" },
  { name: "Nadia Haddad", email: "nadia.haddad@northwind.example", department: "Audit" },
  { name: "Owen Clarke", email: "owen.clarke@northwind.example", department: "Tax" },
];

export const PROJECTS = [
  "Atlas — Audit Automation",
  "Beacon — Contract Review",
  "Cedar — Tax Research",
  "Delta — Data Modernization",
];

/** Small deterministic PRNG so simulated feeds are stable between runs. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pick<T>(rand: () => number, items: readonly T[]): T {
  return items[Math.floor(rand() * items.length)];
}
