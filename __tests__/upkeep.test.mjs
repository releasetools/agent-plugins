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
  owners,
  updatePart,
  verdict,
} from "../plugins/upkeep/bin/upkeep.mjs";

const passed = [{ status: "COMPLETED", conclusion: "SUCCESS" }];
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

describe("verdict", () => {
  it("merges a clean minor update", () => {
    expect(verdict(pull())).toMatchObject({ verdict: "merge", reasons: [] });
  });

  it.each([
    [{ body: renovate("1.2.0", "2.0.0") }, "major update"],
    [
      { body: renovate("1.2.0", "1.3.0", "Disabled by config.") },
      "Renovate config",
    ],
    [
      { files: [{ path: "src/a.ts" }] },
      "touches more than manifests: src/a.ts",
    ],
    [{ statusCheckRollup: [] }, "CI none"],
    [{ mergeStateStatus: "BLOCKED" }, "merge state BLOCKED"],
    [{ isDraft: true }, "draft"],
    [{ changedFiles: 101 }, "lists 2 of 101 changed files"],
  ])("sends %o to review", (overrides, reason) => {
    const ruled = verdict(pull(overrides));
    expect(ruled.verdict).toBe("review");
    expect(ruled.reasons.join("; ")).toContain(reason);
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
    // A stand-in for gh that answers the four calls the sweep makes.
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
            dependency: {
              package: { name: "x" },
              manifest_path: "package.json",
            },
            security_advisory: { severity: "high", ghsa_id: "GHSA-1" },
            security_vulnerability: {
              first_patched_version: { identifier: "1.3.0" },
            },
          },
        ],
      ],
    };
    const gh = path.join(bin, "gh");
    writeFileSync(
      gh,
      `#!${process.execPath}\nconst a = ${JSON.stringify(answers)};\nconst k = process.argv[2];\nconst out = k === "search" && process.argv.includes("app/dependabot") ? [] : a[k];\nprocess.stdout.write(JSON.stringify(out));\n`,
    );
    chmodSync(gh, 0o755);

    const saved = { PATH: process.env.PATH };
    process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
    let printed = "";
    let errors = "";
    try {
      const code = main(["sweep"], {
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
        verdict: "merge",
        author: "app/renovate",
      },
    ]);
    expect(result.alerts).toMatchObject([
      {
        repository: "octo/app",
        package: "x",
        patched: "1.3.0",
        pullRequest: "u7",
      },
    ]);
  });

  it("refuses anything but sweep", () => {
    expect(main([], { stdout: { write() {} }, stderr: { write() {} } })).toBe(
      2,
    );
  });
});
