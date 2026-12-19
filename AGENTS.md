# Working on Threadly

- Read the root and relevant package READMEs before implementation. Trace a working example and its tests.
- Respect the existing architecture and package boundaries. Keep runtime code independent of compiler and bundler dependencies.
- Keep the roadmap and package contracts synchronized with changes. Verify acceptance criteria before declaring work complete. Record important architectural decisions and alternatives.
- Add tests for every implemented feature. Test worker behavior with real workers. Never claim thread safety without appropriate testing.
- Preserve explicit synchronization and ownership semantics. Never silently emulate shared memory with messages.
- Do not introduce unsafe dynamic code evaluation by default.
- Maintain strict TypeScript compatibility and ESM. Avoid unnecessary dependencies. Use English for code, comments, documentation and specifications.
- Update documentation and examples alongside public API changes. Label proposals and experiments accurately.
- Before finishing, review the diff and run relevant checks from [CONTRIBUTING.md](CONTRIBUTING.md). Report failures and untested environments.
- Preserve user work. Stay on the current checkout. Do not commit, publish, push, deploy, assign a license or remove publication safeguards without explicit authorization.

## Readability

- Group related code by responsibility within a package, such as scheduling, RPC or capture analysis. Keep types next to the code that enforces their contracts. Use the package entry point for public exports and import internal modules directly.
- Show the main steps of an operation in execution order. Keep a small, cohesive module together when splitting it would make the reader follow more imports.
- Use domain names for state, units and intermediate results. Represent different kinds of entries explicitly instead of inferring behavior from generated names.
- Separate logical steps with blank lines. Use braces for multiline branches and loops, and keep braces consistent across an if/else chain. Short guard clauses can stay on one line.
- Prefer early returns and named intermediate values to nested conditionals and long chains of callbacks. Extract a function when it gives a distinct operation a clear name. Avoid wrappers that only forward arguments.
- Explain non-obvious constraints near the code they affect, especially ownership, cancellation, ordering and platform behavior. Omit comments that repeat the implementation.
- Keep tests under `tests/<package>/` or `tests/integrations/` and group them by observable behavior. Keep setup, actions and assertions visually distinct. Format source embedded in fixtures like ordinary code unless whitespace or line numbers are part of the test.
- Use the repository Prettier and ESLint settings. Treat complexity warnings as prompts to review the code. Preserve validation, synchronization and cleanup when simplifying control flow.

## Public API documentation

- Write English JSDoc on public functions, classes, methods, types and options at their definitions. Describe what callers can rely on, including defaults, units, ownership, cancellation and failure modes where relevant. Let TypeScript describe the types.
- Include a short `@example` when usage or cleanup is easy to get wrong. Mark experimental APIs with `@experimental`. Keep examples consistent with the package README.
- Check the emitted declarations after moving public symbols. Preserve package export paths, CLI entries and documentation available through editor tooltips.
