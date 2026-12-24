# Exact Screenshot Match

Implement exactly the screenshot and nothing else

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/9c8e720d-0ca1-4c9f-a883-607d9ed6fa21).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating). Use Node 22.18+ (the publisher and scripts import TypeScript directly).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```

## Commands

| Command                  | What it does                                                     |
| ------------------------ | ---------------------------------------------------------------- |
| `npm run dev`            | Start the local dev server                                       |
| `npm run build`          | Production build                                                 |
| `npm run preview`        | Preview the production build                                     |
| `npm run test`           | Run all Vitest tests once                                        |
| `npm run test:watch`     | Run tests in watch mode                                          |
| `npm run lint`           | Run ESLint                                                       |
| `npm run format`         | Format with Prettier                                             |
| `npm run sync:templates` | Snapshot sibling `../template*` repos into `src/data/templates/` |
| `npm run lint:templates` | Check sibling templates against the canonical contract           |
| `npm run publish:serve`  | Run the local publisher API on `127.0.0.1:8788`                  |

`sync:templates` and `lint:templates` expect the sibling template repos (`../template*`) to be present. Publisher assembly/serving commands and API routes are documented in [publisher/README.md](publisher/README.md).

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — data flow, fields, editor state, validation and publishing rules
- [publisher/README.md](publisher/README.md) — assemble, serve and publish API commands
- [src/routes/README.md](src/routes/README.md) — file-based routing conventions
