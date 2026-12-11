// Vite "?raw" imports: the file's contents as a string (used for the in-app
// help guides in docs/client-knowledge-agent/guides/).
declare module "*.md?raw" {
  const text: string;
  export default text;
}
