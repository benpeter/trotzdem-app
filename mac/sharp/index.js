// Stands in for sharp, which transformers.js imports for images; Trotzdem only reads text.
export default function sharp() {
  throw new Error('no images here');
}
