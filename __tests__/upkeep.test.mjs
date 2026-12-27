import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  beyondManifests,
  ciState,
  main,
  namesPackage,
  owners,
  updatePart,
  verdict,
} from "../plugins/upkeep/bin/upkeep.mjs";

const passed = [{ status: "COMPLETED", conclusion: "SUCCESS" }];
const run = (conclusion, startedAt, name = "build") => ({
  name,
  workflowName: "CI",
  status: "COMPLETED",
  conclusion,
  startedAt,
  detailsUrl: `https://ci/${name}`,
});
const aging = { context: "renovate/stability-days", state: "PENDING" };
const renovate = (from, to, automerge = "Enabled.") =>
  `| Package | Change |\n|---|---|\n| x | \`${from}\` → \`${to}\` |\n\n🚦 **Automerge**: ${automerge}`;
const pull = (overrides = {}) => ({
  title: "chore(deps): update dependency x to v1.3.0",
  body: renovate("1.2.0", "1.3.0"),
  isDraft: false,
  files: [{ path: "package.json" }, { path: "pnpm-lock.yaml" }],
  statusCheckRollup: passed,
  mergeStateStatus: "CLEAN",
  ...overrides,
});

let dirs = [];
function scratch() {
  const dir = mkdtempSync(path.join(tmpdir(), "upkeep-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("updatePart", () => {
  it("reads Renovate's table and Dependabot's title", () => {
    expect(updatePart("", renovate("^14.0.6", "^15.0.0"))).toBe("major");
    expect(updatePart("", renovate("v0.17.6", "v0.17.7"))).toBe("patch");
    expect(updatePart("Bump cross-spawn from 7.0.6 to 7.1.2", "")).toBe(
      "minor",
    );
  });

  it("takes the largest part a grouped update moves", () => {
    const body = `${renovate("1.0.0", "1.0.1")}\n| y | \`2.1.0\` → \`3.0.0\` |`;
    expect(updatePart("", body)).toBe("major");
  });

  it("treats a 0.x minor as major, and a digest as unknown", () => {
    expect(updatePart("", renovate("0.38.0", "0.39.0"))).toBe("major");
    expect(updatePart("", renovate("abc1234", "def5678"))).toBeNull();
  });
});

describe("ciState", () => {
  it("passes only when every check finished well", () => {
    expect(ciState([])).toBe("none");
    expect(ciState(passed)).toBe("passed");
    expect(ciState([...passed, { status: "IN_PROGRESS" }])).toBe("pending");
    expect(ciState([...passed, { state: "FAILURE" }])).toBe("failed");
    expect(ciState([...passed, run("CANCELLED", "t1")])).toBe("cancelled");
  });

  it("reads only the newest run of each check", () => {
    expect(ciState([run("CANCELLED", "t1"), run("SUCCESS", "t2")])).toBe(
      "passed",
    );
    expect(ciState([run("SUCCESS", "t2"), run("FAILURE", "t1")])).toBe(
      "passed",
    );
    expect(ciState([run("SUCCESS", "t1"), run("FAILURE", "t2")])).toBe(
      "failed",
    );
    expect(
      ciState([run("CANCELLED", "t1"), run("SUCCESS", "t2", "other")]),
    ).toBe("cancelled");
  });

  it("counts a queued rerun as the newest, though it has no start time", () => {
    const queued = {
      ...run("", "0001-01-01T00:00:00Z"),
      status: "QUEUED",
    };
    expect(ciState([run("SUCCESS", "t1"), queued])).toBe("pending");
  });

  it("counts Renovate's own checks only when they fail", () => {
    const own = (context, state) => ({ context, state });
    expect(ciState([own("renovate/stability-days", "SUCCESS")])).toBe("none");
    expect(
      ciState([...passed, own("renovate/stability-days", "PENDING")]),
    ).toBe("passed");
    expect(ciState([...passed, own("renovate/artifacts", "FAILURE")])).toBe(
      "failed",
    );
  });
});

describe("beyondManifests", () => {
  it("allows manifests, workflows, and vendor/ beside go.sum", () => {
    expect(
      beyondManifests([
        "go.mod",
        "go.sum",
        "vendor/x/y.go",
        ".github/workflows/ci.yml",
        "requirements-dev.txt",
      ]),
    ).toEqual([]);
    expect(beyondManifests(["go.mod", "vendor/x/y.go"])).toEqual([
      "vendor/x/y.go",
    ]);
    expect(beyondManifests(["package.json", "src/index.js"])).toEqual([
      "src/index.js",
    ]);
  });
});

describe("namesPackage", () => {
  it("takes the whole name, not a part of another package's", () => {
    const title = "Update dependency @cloudflare/vite-plugin to v2";
    expect(namesPackage(title, "@cloudflare/vite-plugin")).toBe(true);
    expect(namesPackage(title, "vite")).toBe(false);
    expect(namesPackage("Bump vite from 6.4.5 to 6.4.6", "vite")).toBe(true);
    expect(namesPackage("Bump `vite`, astro and x", "astro")).toBe(true);
    expect(namesPackage("Bump `vite`, astro and x", "vite")).toBe(true);
  });
});

describe("verdict", () => {
  it.each([
    ["a minor update", {}],
    ["a major update", { body: renovate("1.2.0", "2.0.0") }],
    ["a digest", { body: renovate("abc1234", "def5678") }],
    [
      "one Renovate leaves to a person",
      { body: renovate("1.2.0", "1.3.0", "Disabled by config.") },
    ],
    ["an unstable one whose CI passed", { mergeStateStatus: "UNSTABLE" }],
  ])("merges %s once CI passed", (_, overrides) => {
    expect(verdict(pull(overrides))).toMatchObject({
      status: "merge",
      reasons: [],
    });
  });

  it.each([
    ["fix", { statusCheckRollup: [run("FAILURE", "t1")] }, "CI failed"],
    ["fix", { statusCheckRollup: [run("CANCELLED", "t1")] }, "CI cancelled"],
    ["fix", { mergeStateStatus: "DIRTY", statusCheckRollup: [] }, "conflicts"],
    ["fix", { mergeStateStatus: "BEHIND" }, "behind"],
    ["wait", { statusCheckRollup: [{ status: "QUEUED" }] }, "CI pending"],
    ["wait", { mergeStateStatus: "UNKNOWN" }, "still working out"],
    ["ask", { statusCheckRollup: [] }, "CI none"],
    ["ask", { mergeStateStatus: "BLOCKED" }, "merge state BLOCKED"],
    ["ask", { isDraft: true }, "draft"],
    [
      "blocked",
      { statusCheckRollup: [...passed, aging] },
      "minimum release age not met",
    ],
  ])("gives %s to %o", (status, overrides, reason) => {
    const ruled = verdict(pull(overrides));
    expect(ruled.status).toBe(status);
    expect(ruled.reasons.join("; ")).toContain(reason);
  });

  it("asks about a major, or a version it cannot read, when told to", () => {
    const status = (body, overrides) =>
      verdict(pull({ body, ...overrides }), { preventMajor: true }).status;
    expect(status(renovate("1.2.0", "1.3.0"))).toBe("merge");
    expect(status(renovate("1.2.0", "2.0.0"))).toBe("ask");
    expect(status(renovate("abc1234", "def5678"))).toBe("ask");
    // Settle the question before spending a fix on it.
    expect(
      status(renovate("1.2.0", "2.0.0"), {
        statusCheckRollup: [run("FAILURE", "t1")],
      }),
    ).toBe("ask");
  });

  it("lists each version change once, readable or not", () => {
    const body = `${renovate("~> 5", ">= 5")}\n| y | \`v1.0.0\` → \`v1.1.0\` |\n| y | \`v1.0.0\` → \`v1.1.0\` |\n\nNotes: \`1.0.0\` → \`2.0.0\``;
    expect(verdict(pull({ body }))).toMatchObject({
      versions: ["~> 5 → >= 5", "v1.0.0 → v1.1.0"],
      part: "minor",
    });
    expect(
      verdict(pull({ title: "Bump x from 7.0.6 to 7.1.2", body: "" })).versions,
    ).toEqual(["7.0.6 → 7.1.2"]);
  });

  it("reads each version of a grouped Dependabot update", () => {
    const body =
      "Bumps the updates group with 2 updates: [a](u) and [b](u).\n\nUpdates `a` from 4.4.0 to 4.4.1\n<li>moved from 1.0 to 9.0</li>\n\nUpdates `b` from 5.6.0 to 7.1.0\n";
    expect(
      verdict(pull({ title: "Bump the updates group with 2 updates", body }), {
        preventMajor: true,
      }),
    ).toMatchObject({
      status: "ask",
      part: "major",
      versions: ["4.4.0 → 4.4.1", "5.6.0 → 7.1.0"],
    });
  });

  it("names the checks that did not pass, and the files to read closely", () => {
    const ruled = verdict(
      pull({
        statusCheckRollup: [run("SUCCESS", "t1"), run("FAILURE", "t1", "lint")],
        files: [{ path: "package.json" }, { path: "src/a.ts" }],
        changedFiles: 101,
      }),
    );
    expect(ruled.checks).toEqual([
      { name: "lint", state: "failed", url: "https://ci/lint" },
    ]);
    expect(ruled.outside).toEqual(["src/a.ts", "99 files GitHub did not list"]);
  });
});

function settings(home, text, agent = ".claude") {
  const dir = path.join(home, agent);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "upkeep.json"), text);
}

describe("owners", () => {
  it("reads owners from the user's settings", () => {
    const home = scratch();
    settings(home, '{"owners": ["a", "b"]}');
    expect(owners(home)).toEqual(["a", "b"]);
    settings(home, '{"owners": ["b", "c"]}', ".codex");
    expect(owners(home)).toEqual(["a", "b", "c"]);
  });

  it("refuses when the owners are unset", () => {
    expect(() => owners(scratch())).toThrow("set owners in");
  });

  it("names a file that is not JSON", () => {
    const home = scratch();
    settings(home, "[upkeep]");
    expect(() => owners(home)).toThrow("cannot read");
  });
});

describe("main", () => {
  it("sweeps through gh and prints the verdicts", () => {
    const home = scratch();
    settings(home, '{"owners": ["octo"]}');
    const bin = scratch();
    // A stand-in for gh that answers the four calls the sweep makes, and
    // refuses to list anything that could include an archived repository.
    const answers = {
      search: [
        { number: 7, repository: { nameWithOwner: "octo/app" }, url: "u7" },
      ],
      pr: pull(),
      repo: [{ nameWithOwner: "octo/app" }],
      api: [
        [
          {
            number: 3,
            html_url: "a3",
            dependency: {
              package: { name: "x", ecosystem: "npm" },
              manifest_path: "package.json",
              relationship: "transitive",
              scope: "runtime",
            },
            security_advisory: { severity: "high", ghsa_id: "GHSA-1" },
            security_vulnerability: {
              vulnerable_version_range: "< 1.3.0",
              first_patched_version: { identifier: "1.3.0" },
            },
          },
        ],
      ],
    };
    const gh = path.join(bin, "gh");
    writeFileSync(
      gh,
      `#!${process.execPath}\nconst a = ${JSON.stringify(answers)};\nconst k = process.argv[2];\nconst live = { search: "--archived=false", repo: "--no-archived" }[k];\nif (live && !process.argv.includes(live)) process.exit(1);\nconst out = k === "search" && process.argv.includes("app/dependabot") ? [] : a[k];\nprocess.stdout.write(JSON.stringify(out));\n`,
    );
    chmodSync(gh, 0o755);

    const saved = { PATH: process.env.PATH };
    process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
    let printed = "";
    let errors = "";
    try {
      const code = main(["sweep", "--prevent-major-upgrades"], {
        stdout: { write: (text) => (printed += text) },
        stderr: { write: (text) => (errors += text) },
        home,
      });
      expect(errors).toBe("");
      expect(code).toBe(0);
    } finally {
      Object.assign(process.env, saved);
    }
    const result = JSON.parse(printed);
    expect(result.pullRequests).toMatchObject([
      {
        repository: "octo/app",
        number: 7,
        status: "merge",
        author: "app/renovate",
      },
    ]);
    expect(result.alerts).toMatchObject([
      {
        repository: "octo/app",
        url: "a3",
        package: "x",
        ecosystem: "npm",
        relationship: "transitive",
        scope: "runtime",
        vulnerable: "< 1.3.0",
        patched: "1.3.0",
        pullRequest: "u7",
      },
    ]);
  });

  it.each([[[]], [["merge"]], [["sweep", "--prevent-majors"]]])(
    "refuses %j",
    (argv) => {
      expect(
        main(argv, { stdout: { write() {} }, stderr: { write() {} } }),
      ).toBe(2);
    },
  );
});
