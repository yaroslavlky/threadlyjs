# Working on Threadly

- Read [PLAN.md](PLAN.md) before implementation. Select a task and check its prerequisites.
- Respect the existing architecture and package boundaries. Keep runtime code independent of compiler and bundler dependencies.
- Keep PLAN.md synchronized with progress. Preserve stable IDs and mark tasks complete only after verifying acceptance criteria. Record important architectural decisions and alternatives.
- Add tests for every implemented feature. Test worker behavior with real workers. Never claim thread safety without appropriate testing.
- Preserve explicit synchronization and ownership semantics. Never silently emulate shared memory with messages.
- Do not introduce unsafe dynamic code evaluation by default.
- Maintain strict TypeScript compatibility and ESM. Avoid unnecessary dependencies. Use English for code, comments, documentation and specifications.
- Update documentation and examples alongside public API changes. Label proposals and experiments accurately.
- Before finishing, review the diff and run relevant checks from [CONTRIBUTING.md](CONTRIBUTING.md). Report failures and untested environments.
- Preserve user work. Stay on the current checkout. Do not commit, publish, push, deploy, assign a license or remove publication safeguards without explicit authorization.
