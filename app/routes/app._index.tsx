import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData, useNavigate, useNavigation } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import { formatWeight, missingSpecs, parseMaterials } from "../lib/specs";
import { ensureSpecDefinitions } from "../lib/definitions.server";

const PAGE_SIZE = 10;

// Products with their three specs, one page at a time.
// Forward: first + after. Backward: last + before.
const PRODUCT_SPECS_QUERY = `#graphql
  query ProductSpecs($first: Int, $after: String, $last: Int, $before: String) {
    products(first: $first, after: $after, last: $last, before: $before, sortKey: TITLE) {
      nodes {
        id
        title
        weight: metafield(namespace: "custom", key: "weight") { value }
        rating: metafield(namespace: "custom", key: "waterproof_rating") { value }
        materials: metafield(namespace: "custom", key: "materials") { value }
      }
      pageInfo { hasNextPage hasPreviousPage startCursor endCursor }
    }
  }`;

type ProductSpecsResponse = {
  data?: {
    products: {
      nodes: {
        id: string;
        title: string;
        weight: { value: string } | null;
        rating: { value: string } | null;
        materials: { value: string } | null;
      }[];
      pageInfo: {
        hasNextPage: boolean;
        hasPreviousPage: boolean;
        startCursor: string | null;
        endCursor: string | null;
      };
    };
  };
  extensions?: { cost?: unknown };
};

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const setupProblems = await ensureSpecDefinitions(admin);

  const url = new URL(request.url);
  const after = url.searchParams.get("after");
  const before = url.searchParams.get("before");
  const variables = before
    ? { last: PAGE_SIZE, before }
    : { first: PAGE_SIZE, after };

  const response = await admin.graphql(PRODUCT_SPECS_QUERY, { variables });
  const json = (await response.json()) as ProductSpecsResponse;

  // For README question 6: requested and actual cost of one page.
  console.log("ProductSpecs cost", JSON.stringify(json.extensions?.cost));

  const products = json.data?.products;
  if (!products) {
    throw new Response("Could not load products", { status: 500 });
  }

  return {
    setupProblems,
    pageInfo: products.pageInfo,
    rows: products.nodes.map((product) => ({
      id: product.id,
      numericId: product.id.split("/").pop(),
      title: product.title,
      weight: formatWeight(product.weight?.value),
      rating: product.rating?.value ?? "",
      materials: parseMaterials(product.materials?.value).join(", "),
      missing: missingSpecs({
        weight: product.weight?.value,
        rating: product.rating?.value,
        materials: product.materials?.value,
      }),
    })),
  };
};

export default function Index() {
  const { rows, pageInfo, setupProblems } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const navigation = useNavigation();
  const shopify = useAppBridge();

  async function editAProduct() {
    const selected = await shopify.resourcePicker({ type: "product" });
    // Cancelled: undefined (or nothing picked). Do nothing at all.
    if (!selected || selected.length === 0) return;
    const numericId = selected[0].id.split("/").pop();
    navigate(`/app/products/${numericId}`);
  }

  return (
    <s-page heading="Spec Manager">
      <s-button slot="primary-action" variant="primary" onClick={editAProduct}>
        Edit a product
      </s-button>

      {setupProblems.length > 0 && (
        <s-banner tone="critical" heading="Spec Manager isn't fully set up on this store">
          {setupProblems.map((problem) => (
            <s-paragraph key={problem}>{problem}</s-paragraph>
          ))}
        </s-banner>
      )}

      <s-section>
        <s-table
          paginate
          hasNextPage={pageInfo.hasNextPage}
          hasPreviousPage={pageInfo.hasPreviousPage}
          loading={navigation.state === "loading"}
          onNextPage={() => {
            if (pageInfo.endCursor) {
              navigate(`/app?after=${encodeURIComponent(pageInfo.endCursor)}`);
            }
          }}
          onPreviousPage={() => {
            if (pageInfo.startCursor) {
              navigate(`/app?before=${encodeURIComponent(pageInfo.startCursor)}`);
            }
          }}
        >
          <s-table-header-row>
            <s-table-header listSlot="primary">Product</s-table-header>
            <s-table-header>Weight</s-table-header>
            <s-table-header>Waterproof rating</s-table-header>
            <s-table-header>Materials</s-table-header>
            <s-table-header listSlot="secondary">Specs</s-table-header>
          </s-table-header-row>

          <s-table-body>
            {rows.map((row) => (
              <s-table-row key={row.id}>
                <s-table-cell>
                  <s-link href={`/app/products/${row.numericId}`}>{row.title}</s-link>
                </s-table-cell>
                <s-table-cell>{row.weight || "—"}</s-table-cell>
                <s-table-cell>{row.rating || "—"}</s-table-cell>
                <s-table-cell>{row.materials || "—"}</s-table-cell>
                <s-table-cell>
                  {row.missing.length > 0 ? (
                    <s-badge tone="warning">Missing specs</s-badge>
                  ) : (
                    <s-badge tone="success">Complete</s-badge>
                  )}
                </s-table-cell>
              </s-table-row>
            ))}
          </s-table-body>
        </s-table>
      </s-section>
    </s-page>
  );
}
