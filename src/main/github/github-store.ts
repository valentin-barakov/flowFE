// github.bin holds two optional tokens, their logins, the picked repos and projects, and the reviews folder,
// encrypted with safeStorage. The window never sees a token.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  isRepoFullName,
  MAX_SELECTED_PROJECTS,
  MAX_SELECTED_REPOS,
  PROJECT_ID,
} from "../../shared/github.js";
import { writeAtomic } from "../store/atomic-write.js";
import type { SecretBox } from "../store/settings-store.js";
import { GithubError } from "./github-error.js";

const ProjectRefSchema = z.object({
  id: z.string().regex(PROJECT_ID),
  title: z.string().max(200),
});

const GithubDataSchema = z.object({
  repoToken: z.string().nullable(),
  repoLogin: z.string().nullable(),
  projectToken: z.string().nullable(),
  projectLogin: z.string().nullable(),
  selectedRepos: z
    .array(z.string().refine(isRepoFullName))
    .max(MAX_SELECTED_REPOS),
  selectedProjects: z.array(ProjectRefSchema).max(MAX_SELECTED_PROJECTS),
  /** The folder picked for saved PR reviews. Null means `pr-reviews` next to each repo. */
  reviewsDir: z.string().nullable().default(null),
});

export type GithubData = z.infer<typeof GithubDataSchema>;

const EMPTY_DATA: GithubData = {
  repoToken: null,
  repoLogin: null,
  projectToken: null,
  projectLogin: null,
  selectedRepos: [],
  selectedProjects: [],
  reviewsDir: null,
};

export type GithubStore = {
  load(): GithubData;
  save(next: GithubData): void;
};

export function createGithubStore(options: {
  userDataDir: string;
  secrets: SecretBox;
}): GithubStore {
  const file = path.join(options.userDataDir, "github.bin");
  let cache: GithubData | null = null;

  function load(): GithubData {
    if (cache === null) cache = readData();
    return cache;
  }

  function readData(): GithubData {
    if (!existsSync(file) || !options.secrets.isEncryptionAvailable()) return EMPTY_DATA;
    try {
      const parsed = GithubDataSchema.safeParse(
        JSON.parse(options.secrets.decryptString(readFileSync(file))) as unknown,
      );
      return parsed.success ? parsed.data : EMPTY_DATA;
    } catch {
      return EMPTY_DATA;
    }
  }

  function save(next: GithubData): void {
    if (!options.secrets.isEncryptionAvailable()) {
      throw new GithubError(
        "io_error",
        "This Mac cannot encrypt the GitHub tokens right now.",
        false,
      );
    }
    try {
      writeAtomic(file, options.secrets.encryptString(JSON.stringify(next)));
    } catch {
      throw new GithubError("io_error", "Could not save the GitHub settings.", false);
    }
    cache = next;
  }

  return { load, save };
}
