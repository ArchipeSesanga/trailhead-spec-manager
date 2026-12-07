// Creates the spec metafield definitions on a store that doesn't have them yet.
// Leaves existing definitions alone. Never creates spec values.
import type { authenticate } from "../shopify.server";

type Admin = Awaited<ReturnType<typeof authenticate.admin>>["admin"];

type DefinitionSpec = {
  name: string;
  key: string;
  type: string;
  validations: { name: string; value: string }[];
};

// The same definitions as 13.3, copied from the ExistingSpecDefinitions query.
// This is the only copy of the rating's choices in the code, and it's used only
// to create the definition when it's missing. After that, the app reads the
// choices from Shopify, so a merchant's edit in the admin always wins.
export const SPEC_DEFINITIONS: DefinitionSpec[] = [
  {
    name: "Weight",
    key: "weight",
    type: "weight",
    validations: [
      // Paste your min and max exactly as the query returned them, e.g.:
      { name: "min", value: '{"value":1.0,"unit":"GRAMS"}' },
      { name: "max", value: '{"value":25.0,"unit":"KILOGRAMS"}' },
    ],
  },
  {
    name: "Waterproof rating",
    key: "waterproof_rating",
    type: "single_line_text_field",
    validations: [
      {
        name: "choices",
        value: JSON.stringify([
          "Not waterproof",
          "Water-resistant",
          "Waterproof 10 000 mm",
          "Waterproof 20 000 mm",
        ]),
      },
    ],
  },
  {
    name: "Materials",
    key: "materials",
    type: "list.single_line_text_field",
    validations: [],
  },
];

const EXISTING_DEFINITIONS_QUERY = `#graphql
  query SpecDefinitionKeys {
    metafieldDefinitions(ownerType: PRODUCT, namespace: "custom", first: 50) {
      nodes { key }
    }
  }`;

const CREATE_DEFINITION_MUTATION = `#graphql
  mutation CreateSpecDefinition($definition: MetafieldDefinitionInput!) {
    metafieldDefinitionCreate(definition: $definition) {
      createdDefinition { id key }
      userErrors { field message code }
    }
  }`;

/**
 * Makes sure every spec definition exists.
 * Returns problems to show the merchant; an empty list means all is well.
 * Safe to run twice, or by two people at once: an existing definition is skipped,
 * and "already taken" from a run that got there first counts as success.
 */
export async function ensureSpecDefinitions(admin: Admin): Promise<string[]> {
  const problems: string[] = [];

  try {
    const response = await admin.graphql(EXISTING_DEFINITIONS_QUERY);
    const json = (await response.json()) as {
      data?: { metafieldDefinitions: { nodes: { key: string }[] } };
    };
    const existing = new Set(json.data?.metafieldDefinitions.nodes.map((node) => node.key) ?? []);

    for (const spec of SPEC_DEFINITIONS) {
      if (existing.has(spec.key)) continue;

      const created = await admin.graphql(CREATE_DEFINITION_MUTATION, {
        variables: {
          definition: {
            name: spec.name,
            namespace: "custom",
            key: spec.key,
            type: spec.type,
            ownerType: "PRODUCT",
            validations: spec.validations,
            access: { storefront: "PUBLIC_READ" },
          },
        },
      });
      const createdJson = (await created.json()) as {
        data?: {
          metafieldDefinitionCreate: {
            userErrors: { message: string; code: string | null }[];
          };
        };
      };
      const userErrors = (createdJson.data?.metafieldDefinitionCreate.userErrors ?? []).filter(
        (error) => error.code !== "TAKEN",
      );
      if (userErrors.length > 0) {
        problems.push(`${spec.name}: ${userErrors[0].message}`);
      }
    }
  } catch (error) {
    // A missing scope or a failed request lands here, not in userErrors.
    const message = error instanceof Error ? error.message : String(error);
    problems.push(`The app couldn't check or create its spec definitions (${message}).`);
  }

  return problems;
}