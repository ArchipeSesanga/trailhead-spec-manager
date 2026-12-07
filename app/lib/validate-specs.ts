// Reads and checks the edit form on the server, before anything reaches Shopify.
// No Shopify code in here, so it can be unit tested (Assignment 13.4, Part 5).

export const WEIGHT_UNITS = ["GRAMS", "KILOGRAMS", "OUNCES", "POUNDS"] as const;
export type WeightUnit = (typeof WEIGHT_UNITS)[number];

const GRAMS_PER_UNIT: Record<WeightUnit, number> = {
  GRAMS: 1,
  KILOGRAMS: 1000,
  OUNCES: 28.3495,
  POUNDS: 453.592,
};

/** Same maximum as the custom.weight definition from 13.3. */
export const MAX_WEIGHT_GRAMS = 25000;
export const MAX_MATERIALS = 10;
export const MAX_MATERIAL_LENGTH = 60;

const ALLOWED_FIELDS = new Set(["weight_value", "weight_unit", "rating", "materials"]);

export type SpecField = "weight" | "rating" | "materials" | "form";
export type SpecErrors = Partial<Record<SpecField, string>>;

export type ValidSpecs = {
  /** null means: remove the metafield */
  weight: { value: number; unit: WeightUnit } | null;
  rating: string | null;
  materials: string[];
};

export type ValidationResult =
  | { ok: true; specs: ValidSpecs }
  | { ok: false; errors: SpecErrors };

/** One text value for a field; null if missing; "MULTIPLE" if sent more than once. */
function single(form: FormData, name: string): string | null | "MULTIPLE" {
  const values = form.getAll(name);
  if (values.length === 0) return null;
  if (values.length > 1) return "MULTIPLE";
  const value = values[0];
  return typeof value === "string" ? value.trim() : "MULTIPLE";
}

/**
 * @param form          the submitted form, as the server received it
 * @param ratingChoices the waterproof rating's choices, read from Shopify's definition
 */
export function validateSpecs(form: FormData, ratingChoices: string[]): ValidationResult {
  const errors: SpecErrors = {};

  // Anything the form shouldn't send is refused outright.
  for (const name of form.keys()) {
    if (!ALLOWED_FIELDS.has(name)) {
      errors.form = `Unexpected field: ${name}`;
    }
  }

  // Weight: empty means remove; otherwise a positive number with a known unit.
  let weight: ValidSpecs["weight"] = null;
  const weightValue = single(form, "weight_value");
  const weightUnit = single(form, "weight_unit");
  if (weightValue === "MULTIPLE" || weightUnit === "MULTIPLE") {
    errors.weight = "Send one weight.";
  } else if (weightValue) {
    const amount = Number(weightValue);
    const unit = (weightUnit ?? "").toUpperCase() as WeightUnit;
    if (!Number.isFinite(amount) || amount <= 0) {
      errors.weight = "Enter a weight above 0.";
    } else if (!WEIGHT_UNITS.includes(unit)) {
      errors.weight = "Choose a unit for the weight.";
    } else if (amount * GRAMS_PER_UNIT[unit] > MAX_WEIGHT_GRAMS) {
      errors.weight = "Weight can't be more than 25 kg.";
    } else {
      weight = { value: amount, unit };
    }
  }

  // Rating: empty means remove; otherwise exactly one of the definition's choices.
  let rating: string | null = null;
  const ratingValue = single(form, "rating");
  if (ratingValue === "MULTIPLE") {
    errors.rating = "Choose one rating.";
  } else if (ratingValue) {
    if (!ratingChoices.includes(ratingValue)) {
      errors.rating = "Choose one of the listed ratings.";
    } else {
      rating = ratingValue;
    }
  }

  // Materials: trimmed, blanks and repeats dropped, a sensible limit.
  const materials: string[] = [];
  const seen = new Set<string>();
  for (const entry of form.getAll("materials")) {
    if (typeof entry !== "string") {
      errors.materials = "Materials must be text.";
      continue;
    }
    const material = entry.trim();
    if (material === "") continue;
    if (material.length > MAX_MATERIAL_LENGTH) {
      errors.materials = `Each material can be at most ${MAX_MATERIAL_LENGTH} characters.`;
      continue;
    }
    const key = material.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    materials.push(material);
  }
  if (materials.length > MAX_MATERIALS) {
    errors.materials = `Add at most ${MAX_MATERIALS} materials.`;
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, specs: { weight, rating, materials } };
}