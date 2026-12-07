// Reading and describing a product's specs.
// No Shopify code in here: plain functions, easy to unit test.

export type RawSpecs = {
  weight: string | null | undefined;
  rating: string | null | undefined;
  materials: string | null | undefined;
};

type Weight = { value: number; unit: string };

const UNIT_LABELS: Record<string, string> = {
  GRAMS: "g",
  KILOGRAMS: "kg",
  OUNCES: "oz",
  POUNDS: "lb",
};

/** custom.weight arrives as a JSON string: {"value":1.6,"unit":"KILOGRAMS"} */
export function parseWeight(raw: string | null | undefined): Weight | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed?.value !== "number" || typeof parsed?.unit !== "string") {
      return null;
    }
    return { value: parsed.value, unit: parsed.unit };
  } catch {
    return null;
  }
}

/** "1.6 kg", "420 g", or "" when there is no weight. */
export function formatWeight(raw: string | null | undefined): string {
  const weight = parseWeight(raw);
  if (!weight) return "";
  const unit = UNIT_LABELS[weight.unit.toUpperCase()] ?? weight.unit.toLowerCase();
  return `${Number(weight.value.toFixed(2))} ${unit}`;
}

/** custom.materials arrives as a JSON array in a string: ["Nylon","Down"] */
export function parseMaterials(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((m): m is string => typeof m === "string" && m.trim() !== "")
      : [];
  } catch {
    return [];
  }
}

/**
 * The "Missing specs" rule (README question 3).
 * A spec is missing when the theme would hide it: no weight, no rating,
 * or no non-empty material. Returns the names of the missing specs.
 */
export function missingSpecs(specs: RawSpecs): string[] {
  const missing: string[] = [];
  if (!parseWeight(specs.weight)) missing.push("weight");
  if (!specs.rating?.trim()) missing.push("waterproof rating");
  if (parseMaterials(specs.materials).length === 0) missing.push("materials");
  return missing;
}