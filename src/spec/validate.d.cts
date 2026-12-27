import type { Project } from './types.js';
declare const validate: {
  (value: unknown): value is Project;
  errors?: { instancePath:string; message:string }[];
};
export = validate;
