// just-clone ships index.d.ts but its package.json "exports" hides it from
// bundler resolution.
declare module 'just-clone' {
  export default function clone<T extends object>(obj: T): T;
}
