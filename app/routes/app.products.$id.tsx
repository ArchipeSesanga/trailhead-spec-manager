import { useEffect, useMemo, useRef, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { SaveBar, useAppBridge } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import { parseMaterials, parseWeight } from "../lib/specs";
import { validateSpecs, type SpecErrors } from "../lib/validate-specs";

type Admin = Awaited<ReturnType<typeof authenticate.admin>>["admin"];

// One product's specs.
const PRODUCT_SPECS_QUERY = `#graphql
  query ProductSpecsForEdit($id: ID!) {
    product(id: $id) {
      id
      title
      weight: metafield(namespace: "custom", key: "weight") { value }
      rating: metafield(namespace: "custom", key: "waterproof_rating") { value }
      materials: metafield(namespace: "custom", key: "materials") { value }
    }
  }`;

// The rating's choices, read from Shopify's definition: the only copy.
const RATING_CHOICES_QUERY = `#graphql
  query RatingChoices {
    metafieldDefinitions(ownerType: PRODUCT, namespace: "custom", key: "waterproof_rating", first: 1) {
      nodes { validations { name value } }
    }
  }`;

// Saves every spec that has a value, in one call.
const SET_SPECS_MUTATION = `#graphql
  mutation SetSpecs($metafields: [MetafieldsSetInput!]!) {
    metafieldsSet(metafields: $metafields) {
      metafields { key value }
      userErrors { field message code }
    }
  }`;

// Removes specs the merchant emptied (never saved as blank).
const DELETE_SPECS_MUTATION = `#graphql
  mutation DeleteSpecs($metafields: [MetafieldIdentifierInput!]!) {
    metafieldsDelete(metafields: $metafields) {
      deletedMetafields { key }
      userErrors { field message }
    }
  }`;

type ShopifyUserError = { field: string[] | null; message: string };

async function getRatingChoices(admin: Admin): Promise<string[]> {
  const response = await admin.graphql(RATING_CHOICES_QUERY);
  const json = (await response.json()) as {
    data?: {
      metafieldDefinitions: { nodes: { validations: { name: string; value: string }[] }[] };
    };
  };
  const choices = json.data?.metafieldDefinitions.nodes[0]?.validations.find(
    (validation) => validation.name === "choices",
  );
  if (!choices) return [];
  try {
    const parsed = JSON.parse(choices.value);
    return Array.isArray(parsed) ? parsed.filter((c): c is string => typeof c === "string") : [];
  } catch {
    return [];
  }
}

function productGid(id: string | undefined): string {
  if (!id || !/^\d+$/.test(id)) throw new Response("Product not found", { status: 404 });
  return `gid://shopify/Product/${id}`;
}

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const id = productGid(params.id);

  const response = await admin.graphql(PRODUCT_SPECS_QUERY, { variables: { id } });
  const json = (await response.json()) as {
    data?: {
      product: {
        id: string;
        title: string;
        weight: { value: string } | null;
        rating: { value: string } | null;
        materials: { value: string } | null;
      } | null;
    };
  };
  const product = json.data?.product;
  if (!product) throw new Response("Product not found", { status: 404 });

  const weight = parseWeight(product.weight?.value);
  return {
    product: {
      id: product.id,
      title: product.title,
      weightValue: weight ? String(weight.value) : "",
      weightUnit: weight ? weight.unit.toUpperCase() : "GRAMS",
      rating: product.rating?.value ?? "",
      materials: parseMaterials(product.materials?.value),
    },
    ratingChoices: await getRatingChoices(admin),
  };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const ownerId = productGid(params.id);

  // The server decides: check everything before any mutation.
  const form = await request.formData();
  const result = validateSpecs(form, await getRatingChoices(admin));
  if (!result.ok) return { ok: false as const, errors: result.errors };

  const { weight, rating, materials } = result.specs;
  const toSet: { field: keyof SpecErrors; input: Record<string, string> }[] = [];
  const toDelete: { ownerId: string; namespace: string; key: string }[] = [];

  if (weight) {
    toSet.push({
      field: "weight",
      input: { ownerId, namespace: "custom", key: "weight", type: "weight", value: JSON.stringify(weight) },
    });
  } else {
    toDelete.push({ ownerId, namespace: "custom", key: "weight" });
  }

  if (rating) {
    toSet.push({
      field: "rating",
      input: { ownerId, namespace: "custom", key: "waterproof_rating", type: "single_line_text_field", value: rating },
    });
  } else {
    toDelete.push({ ownerId, namespace: "custom", key: "waterproof_rating" });
  }

  if (materials.length > 0) {
    toSet.push({
      field: "materials",
      input: { ownerId, namespace: "custom", key: "materials", type: "list.single_line_text_field", value: JSON.stringify(materials) },
    });
  } else {
    toDelete.push({ ownerId, namespace: "custom", key: "materials" });
  }

  if (toSet.length > 0) {
    const response = await admin.graphql(SET_SPECS_MUTATION, {
      variables: { metafields: toSet.map((item) => item.input) },
    });
    const json = (await response.json()) as {
      data?: { metafieldsSet: { userErrors: ShopifyUserError[] } };
    };
    const userErrors = json.data?.metafieldsSet.userErrors ?? [];
    if (userErrors.length > 0) {
      // Shopify's refusal goes under the field it belongs to.
      const errors: SpecErrors = {};
      for (const error of userErrors) {
        const index = Number(error.field?.[1]);
        const field = toSet[index]?.field ?? "form";
        errors[field] = error.message;
      }
      return { ok: false as const, errors };
    }
  }

  if (toDelete.length > 0) {
    const response = await admin.graphql(DELETE_SPECS_MUTATION, {
      variables: { metafields: toDelete },
    });
    const json = (await response.json()) as {
      data?: { metafieldsDelete: { userErrors: ShopifyUserError[] } };
    };
    const userErrors = json.data?.metafieldsDelete.userErrors ?? [];
    if (userErrors.length > 0) {
      return { ok: false as const, errors: { form: userErrors[0].message } };
    }
  }

  return { ok: true as const };
};

export default function EditProductRoute() {
  const data = useLoaderData<typeof loader>();
  // A different product starts a fresh form.
  return <EditSpecs key={data.product.id} {...data} />;
}

type Material = { key: number; value: string };

function EditSpecs({ product, ratingChoices }: Awaited<ReturnType<typeof loader>>) {
  const shopify = useAppBridge();
  const fetcher = useFetcher<typeof action>();
  const isSaving = fetcher.state !== "idle";

  const nextKey = useRef(0);
  const toMaterials = (values: string[]): Material[] =>
    values.map((value) => ({ key: nextKey.current++, value }));

  const [weightValue, setWeightValue] = useState(product.weightValue);
  const [weightUnit, setWeightUnit] = useState(product.weightUnit);
  const [rating, setRating] = useState(product.rating);
  const [materials, setMaterials] = useState<Material[]>(() => toMaterials(product.materials));

  const initial = useMemo(
    () => JSON.stringify([product.weightValue, product.weightUnit, product.rating, product.materials]),
    [product],
  );
  const current = JSON.stringify([weightValue, weightUnit, rating, materials.map((m) => m.value)]);
  const isDirty = current !== initial;

  const errors: SpecErrors = fetcher.data && !fetcher.data.ok ? fetcher.data.errors : {};

  function discard() {
    setWeightValue(product.weightValue);
    setWeightUnit(product.weightUnit);
    setRating(product.rating);
    setMaterials(toMaterials(product.materials));
  }

  function save() {
    if (isSaving) return; // can't be pressed twice
    const form = new FormData();
    form.append("weight_value", weightValue);
    form.append("weight_unit", weightUnit);
    form.append("rating", rating);
    for (const material of materials) form.append("materials", material.value);
    fetcher.submit(form, { method: "post" });
  }

  // A toast only on success, then the form shows what's stored.
  const handled = useRef<unknown>(null);
  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data || handled.current === fetcher.data) return;
    handled.current = fetcher.data;
    if (fetcher.data.ok) {
      shopify.toast.show("Specs saved");
      discard();
    }
  });

  return (
    <s-page heading={product.title}>
      <s-link slot="breadcrumb-actions" href="/app">Products</s-link>

      <SaveBar id="spec-save-bar" open={isDirty}>
        <button variant="primary" onClick={save} loading={isSaving ? "" : undefined} disabled={isSaving}></button>
        <button onClick={discard} disabled={isSaving}></button>
      </SaveBar>

      {errors.form && <s-banner tone="critical">{errors.form}</s-banner>}
      {ratingChoices.length === 0 && (
        <s-banner tone="warning">
          The waterproof rating definition has no choices yet, so a rating can't be set.
        </s-banner>
      )}

      <s-section heading="Weight">
        <s-stack direction="inline" gap="base">
          <s-number-field
            label="Weight"
            value={weightValue}
            min={0}
            step={0.01}
            error={errors.weight}
            onInput={(event) => setWeightValue(event.currentTarget.value)}
          />
          <s-select label="Unit" value={weightUnit} onChange={(event) => setWeightUnit(event.currentTarget.value)}>
            <s-option value="GRAMS">g</s-option>
            <s-option value="KILOGRAMS">kg</s-option>
            <s-option value="OUNCES">oz</s-option>
            <s-option value="POUNDS">lb</s-option>
          </s-select>
        </s-stack>
      </s-section>

      <s-section heading="Waterproof rating">
        <s-select
          label="Waterproof rating"
          value={rating}
          error={errors.rating}
          onChange={(event) => setRating(event.currentTarget.value)}
        >
          <s-option value="">Not set</s-option>
          {ratingChoices.map((choice) => (
            <s-option key={choice} value={choice}>{choice}</s-option>
          ))}
        </s-select>
      </s-section>

      <s-section heading="Materials">
        <s-stack gap="base">
          {materials.map((material, index) => (
            <s-stack key={material.key} direction="inline" gap="base">
              <s-text-field
                label={`Material ${index + 1}`}
                value={material.value}
                onInput={(event) => {
                  const value = event.currentTarget.value;
                  setMaterials((list) => list.map((m) => (m.key === material.key ? { ...m, value } : m)));
                }}
              />
              <s-button
                accessibilityLabel={`Remove material ${index + 1}`}
                onClick={() => setMaterials((list) => list.filter((m) => m.key !== material.key))}
              >
                Remove
              </s-button>
            </s-stack>
          ))}
          {errors.materials && <s-text tone="critical">{errors.materials}</s-text>}
          <s-button onClick={() => setMaterials((list) => [...list, ...toMaterials([""])])}>
            Add material
          </s-button>
        </s-stack>
      </s-section>
    </s-page>
  );
}