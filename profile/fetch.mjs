// Reads public GitHub data via GraphQL and writes profile/data/github.json.
// Without GITHUB_TOKEN it prints a message and exits cleanly.
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(await readFile(join(here, "config.json"), "utf8"));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log("No GITHUB_TOKEN set: skipping fetch. Cards will keep the sample data.");
  process.exit(0);
}

const query = `
query($login: String!) {
  user(login: $login) {
    followers { totalCount }
    following { totalCount }
    repositories(ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC, first: 100, orderBy: {field: STARGAZERS, direction: DESC}) {
      totalCount
      nodes { name stargazerCount languages(first: 10) { edges { size node { name color } } } }
    }
    contributionsCollection {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount color } }
      }
    }
  }
}`;

const res = await fetch("https://api.github.com/graphql", {
  method: "POST",
  headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify({ query, variables: { login: config.username } }),
});
if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
const { data, errors } = await res.json();
if (errors) throw new Error(JSON.stringify(errors));

const u = data.user;
const repos = u.repositories.nodes;
const langs = {};
for (const r of repos) {
  for (const e of r.languages.edges) {
    const l = (langs[e.node.name] ??= { name: e.node.name, color: e.node.color, size: 0 });
    l.size += e.size;
  }
}
const days = u.contributionsCollection.contributionCalendar.weeks.flatMap((w) => w.contributionDays);

const out = {
  fetchedAt: new Date().toISOString(),
  sample: false,
  followers: u.followers.totalCount,
  following: u.following.totalCount,
  commits: u.contributionsCollection.totalCommitContributions,
  prs: u.contributionsCollection.totalPullRequestContributions,
  issues: u.contributionsCollection.totalIssueContributions,
  stars: repos.reduce((s, r) => s + r.stargazerCount, 0),
  repos: u.repositories.totalCount,
  languages: Object.values(langs).sort((a, b) => b.size - a.size),
  contributions: { total: u.contributionsCollection.contributionCalendar.totalContributions, days },
};

await mkdir(join(here, "data"), { recursive: true });
await writeFile(join(here, "data", "github.json"), JSON.stringify(out, null, 2));
console.log(`Saved profile/data/github.json (${out.contributions.total} contributions, ${out.repos} repos).`);
