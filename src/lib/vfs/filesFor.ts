export interface VfsFile {
  name: string;
  content: string;
  modified?: boolean;
}

export function filesFor(snapshot: { kind: string; html: string }): VfsFile[] {
  return [
    {
      name: 'index.html',
      content: snapshot.html,
      modified: false,
    },
  ];
}

export function filesToHtml(files: VfsFile[]): string {
  return files.find(file => file.name === 'index.html')?.content ?? files[0]?.content ?? '';
}
