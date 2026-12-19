declare module 'sql.js' {
  export interface Statement {
    bind(values?: unknown[]): boolean;
    step(): boolean;
    get(): unknown[];
    free(): boolean;
  }
  export interface QueryExecResult { columns: string[]; values: unknown[][]; }
  export interface Database {
    run(sql: string, params?: unknown[]): Database;
    exec(sql: string): QueryExecResult[];
    prepare(sql: string): Statement;
    export(): Uint8Array;
    close(): void;
  }
  export interface SqlJsStatic { Database: new (data?: ArrayLike<number> | Buffer | null) => Database; }
  export default function initSqlJs(config?: { locateFile?: (file: string) => string }): Promise<SqlJsStatic>;
}
declare module '*.jpg' { const src: string; export default src; }
declare module '*.png' { const src: string; export default src; }
