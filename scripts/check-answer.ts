/**
 * Usage: npx tsx scripts/check-answer.ts <article-view.json> <answer.txt>
 *
 * article-view.json is the structuredContent that get_article returned;
 * answer.txt is what the assistant then told the reader.
 */
import { readFileSync } from "node:fs";
import { checkAnswer } from "../src/compliance.js";

const [viewPath, answerPath] = process.argv.slice(2);
if (!viewPath || !answerPath) {
  console.error("Usage: npx tsx scripts/check-answer.ts <article-view.json> <answer.txt>");
  process.exit(2);
}
const report = checkAnswer(readFileSync(answerPath, "utf8"), JSON.parse(readFileSync(viewPath, "utf8")));
console.log(JSON.stringify(report, null, 2));
process.exit(report.passed ? 0 : 1);
