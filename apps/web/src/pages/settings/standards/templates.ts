import data from "../../../../../api/src/routes/torchling-org/public-library/data.json";
export const standardTemplates = data.families.norms.map(({ id, ...document }) => ({
  code: id,
  ...document,
}));
