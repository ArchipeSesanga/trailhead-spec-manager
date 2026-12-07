import { describe, expect, it } from "vitest";
import { validateSpecs } from "./validate-specs";

const CHOICES = [
  "Not waterproof",
  "Water-resistant",
  "Waterproof 10 000 mm",
  "Waterproof 20 000 mm",
];

function form(fields: [string, string][]): FormData {
  const data = new FormData();
  for (const [name, value] of fields) data.append(name, value);
  return data;
}

describe("validateSpecs", () => {
  it("accepts a complete, valid form", () => {
    const result = validateSpecs(
      form([
        ["weight_value", "1.6"],
        ["weight_unit", "KILOGRAMS"],
        ["rating", "Waterproof 20 000 mm"],
        ["materials", "Ripstop nylon"],
        ["materials", "Aluminium frame"],
      ]),
      CHOICES,
    );
    expect(result).toEqual({
      ok: true,
      specs: {
        weight: { value: 1.6, unit: "KILOGRAMS" },
        rating: "Waterproof 20 000 mm",
        materials: ["Ripstop nylon", "Aluminium frame"],
      },
    });
  });

  it("treats empty fields as 'remove', not as errors", () => {
    const result = validateSpecs(
      form([["weight_value", ""], ["weight_unit", "GRAMS"], ["rating", ""]]),
      CHOICES,
    );
    expect(result).toEqual({
      ok: true,
      specs: { weight: null, rating: null, materials: [] },
    });
  });

  it("refuses a weight of -60 g", () => {
    const result = validateSpecs(
      form([["weight_value", "-60"], ["weight_unit", "GRAMS"]]),
      CHOICES,
    );
    expect(result).toEqual({ ok: false, errors: { weight: "Enter a weight above 0." } });
  });

  it("refuses zero and text as a weight", () => {
    for (const value of ["0", "heavy"]) {
      const result = validateSpecs(form([["weight_value", value], ["weight_unit", "GRAMS"]]), CHOICES);
      expect(result.ok).toBe(false);
    }
  });

  it("refuses an unknown unit", () => {
    const result = validateSpecs(form([["weight_value", "5"], ["weight_unit", "STONE"]]), CHOICES);
    expect(result).toEqual({ ok: false, errors: { weight: "Choose a unit for the weight." } });
  });

  it("refuses a weight over 25 kg", () => {
    const result = validateSpecs(form([["weight_value", "26"], ["weight_unit", "KILOGRAMS"]]), CHOICES);
    expect(result.ok).toBe(false);
  });

  it("refuses a rating that isn't one of the definition's choices", () => {
    const result = validateSpecs(form([["rating", "Waterproof 50 000 mm"]]), CHOICES);
    expect(result).toEqual({ ok: false, errors: { rating: "Choose one of the listed ratings." } });
  });

  it("trims materials and drops blanks and repeats", () => {
    const result = validateSpecs(
      form([
        ["materials", "  Nylon "],
        ["materials", ""],
        ["materials", "nylon"],
        ["materials", "Down"],
      ]),
      CHOICES,
    );
    expect(result.ok && result.specs.materials).toEqual(["Nylon", "Down"]);
  });

  it("refuses more than 10 materials", () => {
    const fields = Array.from({ length: 11 }, (_, i): [string, string] => ["materials", `Material ${i}`]);
    expect(validateSpecs(form(fields), CHOICES).ok).toBe(false);
  });

  it("refuses a form that sends fields it shouldn't", () => {
    const result = validateSpecs(form([["price", "0.01"]]), CHOICES);
    expect(result).toEqual({ ok: false, errors: { form: "Unexpected field: price" } });
  });
});