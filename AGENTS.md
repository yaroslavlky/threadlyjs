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

- Keep package entry points easy to scan. Show the main steps of an operation in execution order and keep the details with the module that owns them.
- Use domain names for state, units and intermediate results. Represent different kinds of entries explicitly instead of inferring behavior from generated names.
- Separate logical steps with blank lines. Use braces for multiline branches and loops, and keep braces consistent across an if/else chain. Short guard clauses can stay on one line.
- Prefer early returns and named intermediate values to nested conditionals and long chains of callbacks. Extract a function when it gives a distinct operation a clear name. Avoid wrappers that only forward arguments.
- Explain non-obvious constraints near the code they affect, especially ownership, cancellation, ordering and platform behavior. Use JSDoc for public contracts and omit comments that repeat the implementation.
- Group tests by observable behavior. Keep setup, actions and assertions visually distinct. Format source embedded in fixtures like ordinary code unless whitespace or line numbers are part of the test.
- Use the repository Prettier and ESLint settings. Treat complexity warnings as prompts to review the code. Preserve validation, synchronization and cleanup when simplifying control flow.
