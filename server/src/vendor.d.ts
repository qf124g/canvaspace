// 无类型声明的第三方模块补丁
declare module 'pdf-parse' {
  interface ParseOptions {
    partial?: number[];
    first?: number;
    last?: number;
  }

  interface TextResult {
    text: string;
    total: number;
  }

  export class PDFParse {
    constructor(options: { data: Buffer | Uint8Array });
    getText(params?: ParseOptions): Promise<TextResult>;
    destroy(): Promise<void>;
  }
}