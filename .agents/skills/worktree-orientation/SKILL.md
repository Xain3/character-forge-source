---
name: worktree-orientation
description: Orient to the active Git worktree and locate its tools and project commands, especially in a fresh checkout or when paths or commands appear missing.
---

# Worktree orientation

At the start of work, establish the shell's current directory and Git worktree root with `pwd` and `git rev-parse --show-toplevel`. Treat the worktree selected for the task as authoritative; if the shell or editor points elsewhere, correct the working directory before proceeding. Never assume an absolute path from another checkout or chat applies here.

Inspect this worktree's instructions and project files to identify the relevant subdirectory, package manager, scripts, and expected tool versions. Run commands from the directory that owns them, deriving paths from the current root. A fresh worktree may not have its own dependencies or virtual environment; check before assuming a tool is unavailable, and follow the project's setup instructions when needed. Do not copy credentials or data from another checkout or install dependencies without the authorization appropriate to the task.

If a file or command cannot be found, first check the working directory, worktree root, environment, and tool resolution. Distinguish a wrong directory or missing checkout-specific setup from a genuinely missing file or tool. Recheck orientation after switching worktrees or execution environments. Preserve existing changes when switching or preparing a worktree.
