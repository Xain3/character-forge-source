# Security

## Report a security issue privately

Email [Andrea Pandolfo](mailto:andrea.pandolfo@gmail.com) with the affected
version or commit, operating system, impact and steps to reproduce using
synthetic data. Please keep security reports out of public issues and pull
requests until a fix or disclosure plan is agreed.

Remove credentials, personal information, prompts and private artwork from
examples. Do not send live keys, databases, complete logs or project archives.
If a credential was exposed, revoke or rotate it with its provider immediately.

## Run Character Forge locally

Character Forge is a single-user application without authentication. Keep the
API and worker environment on a trusted machine and the API bound to loopback.
Only use trusted workflows, endpoints and image files. Check which provider
will receive your images and prompts before starting generation.

## Review contributions safely

Use an isolated clone without provider or cloud credentials for untrusted
changes. A configured checkout hook can copy local environment files into
new worktrees. Inspect changes to hooks, workflows, scripts and dependencies
before running them. Use sample data and check screenshots and logs before
sharing them.
