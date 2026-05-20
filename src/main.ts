import {
    App,
    MarkdownView,
    Plugin,
    Notice,
    MarkdownRenderer,
    Component,
    PluginSettingTab,
    Setting,
    TFile,
} from 'obsidian';
import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';

const MM_PER_PX = 25.4 / 96;
const CANVAS_SCALE = 2;

interface ContinuousPDFSettings {
    exportWidth: number;
    showRibbonIcon: boolean;
    exportFolder: string;
}

const DEFAULT_SETTINGS: ContinuousPDFSettings = {
    exportWidth: 800,
    showRibbonIcon: true,
    exportFolder: '',
};

export default class ContinuousPDFPlugin extends Plugin {
    settings!: ContinuousPDFSettings;

    async onload() {
        await this.loadSettings();

        this.addCommand({
            id: 'export-as-continuous-pdf',
            name: 'Export as continuous PDF',
            callback: () => this.exportContinuousPDF(),
        });

        if (this.settings.showRibbonIcon) {
            this.addRibbonIcon('file-down', 'Continuous PDF Export', () => {
                this.exportContinuousPDF();
            });
        }

        this.addSettingTab(new ContinuousPDFSettingTab(this.app, this));
    }

    async loadSettings() {
        this.settings = { ...DEFAULT_SETTINGS, ...(await this.loadData()) };
    }

    async saveSettings() {
        await this.saveData(this.settings);
    }

    async exportContinuousPDF() {
        const file = this.app.workspace.getActiveFile();
        if (!file) {
            new Notice('No active file');
            return;
        }

        const progressNotice = new Notice('Rendering...', 0);

        try {
            const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
            const content =
                activeView && activeView.file === file
                    ? activeView.editor.getValue()
                    : await this.app.vault.read(file);

            const container = document.createElement('div');
            container.className = 'continuous-pdf-export-container markdown-reading-view markdown-preview-view';
            container.style.position = 'absolute';
            container.style.left = '-9999px';
            container.style.top = '0';
            container.style.width = `${this.settings.exportWidth}px`;
            document.body.appendChild(container);

            try {
                const component = new Component();
                component.load();

                await MarkdownRenderer.renderMarkdown(
                    content,
                    container,
                    file.path,
                    component,
                );

                await this.resolveLocalImages(container, file.path);

                await this.waitForAsyncContent(container);

                const canvas = await html2canvas(container, {
                    scale: CANVAS_SCALE,
                    useCORS: true,
                    logging: false,
                    backgroundColor: '#ffffff',
                    windowWidth: this.settings.exportWidth,
                });

                component.unload();

                const cssW = canvas.width / CANVAS_SCALE;
                const cssH = canvas.height / CANVAS_SCALE;
                const pdfW = cssW * MM_PER_PX;
                const pdfH = cssH * MM_PER_PX;

                progressNotice.setMessage('Generating PDF...');

                const pdf = new jsPDF({
                    unit: 'mm',
                    format: [pdfW, pdfH],
                    hotfixes: ['px_scaling'],
                });

                const imgData = canvas.toDataURL('image/png');
                pdf.addImage(imgData, 'PNG', 0, 0, pdfW, pdfH);

                const pdfData = pdf.output('arraybuffer');

                const saveResult = await this.getSavePath(file);
                if (!saveResult) {
                    progressNotice.hide();
                    return;
                }

                if (saveResult.isExternal) {
                    const fs = (window as any).require('fs');
                    const path = (window as any).require('path');
                    const dir = path.dirname(saveResult.path);
                    if (!fs.existsSync(dir)) {
                        fs.mkdirSync(dir, { recursive: true });
                    }
                    fs.writeFileSync(saveResult.path, Buffer.from(pdfData));
                } else {
                    await this.app.vault.createBinary(saveResult.path, pdfData);
                }

                progressNotice.hide();
                new Notice(`PDF saved: ${saveResult.path}`);
            } finally {
                container.remove();
            }
        } catch (e) {
            progressNotice.hide();
            const message = e instanceof Error ? e.message : String(e);
            new Notice(`Export failed: ${message}`);
            console.error('Continuous PDF Export error:', e);
        }
    }

    private async getSavePath(file: TFile): Promise<{ path: string; isExternal: boolean } | null> {
        const defaultName = `${file.basename}.pdf`;

        try {
            const remote = this.tryGetRemote();
            if (!remote) throw new Error('No remote');

            const defaultDir =
                this.settings.exportFolder ||
                (file.parent?.path ?? '').replace(/\//g, require('path').sep);

            const defaultPath = defaultDir
                ? require('path').join(defaultDir, defaultName)
                : defaultName;

            const result = await remote.dialog.showSaveDialog(remote.getCurrentWindow(), {
                title: 'Export PDF',
                defaultPath: defaultPath,
                filters: [{ name: 'PDF Files', extensions: ['pdf'] }],
            });

            if (result.canceled || !result.filePath) {
                return null;
            }

            const basePath: string =
                (this.app.vault.adapter as any).getBasePath?.() ?? '';
            const normalizedPath = result.filePath.replace(/\\/g, '/');
            const normalizedBase = basePath.replace(/\\/g, '/');

            if (normalizedBase && normalizedPath.startsWith(normalizedBase + '/')) {
                const vaultRelPath = normalizedPath.substring(normalizedBase.length + 1);
                return { path: vaultRelPath, isExternal: false };
            }

            if (normalizedBase && normalizedPath === normalizedBase) {
                return { path: defaultName, isExternal: false };
            }

            return { path: result.filePath, isExternal: true };
        } catch {
            const parentPath = file.parent?.path ?? '';
            const folder = this.settings.exportFolder || parentPath;
            const basePath = folder ? `${folder}/${file.basename}` : file.basename;

            let pdfPath = `${basePath}.pdf`;
            let counter = 1;
            while (this.app.vault.getAbstractFileByPath(pdfPath)) {
                pdfPath = `${basePath} (${counter}).pdf`;
                counter++;
            }

            return { path: pdfPath, isExternal: false };
        }
    }

    private tryGetRemote(): any {
        try {
            return (window as any).require('@electron/remote');
        } catch {
            try {
                return (window as any).require('electron').remote;
            } catch {
                return null;
            }
        }
    }

    private async resolveLocalImages(container: HTMLElement, sourcePath: string): Promise<void> {
        const images = Array.from(container.querySelectorAll('img'));
        const sourceDir = sourcePath.substring(0, sourcePath.lastIndexOf('/') + 1);
        const basePath: string = (
            (this.app.vault.adapter as any).getBasePath?.() ?? ''
        ).replace(/\\/g, '/');

        for (const img of images) {
            const src = img.getAttribute('src');
            if (!src || src.startsWith('data:')) continue;
            if (src.startsWith('http://') || src.startsWith('https://')) continue;

            try {
                let vaultPath = '';

                if (src.startsWith('app://local/')) {
                    const fsPath = decodeURIComponent(src.slice('app://local/'.length)).replace(
                        /\\/g,
                        '/',
                    );
                    if (basePath && fsPath.startsWith(basePath + '/')) {
                        vaultPath = fsPath.slice(basePath.length + 1);
                    } else if (basePath && fsPath === basePath) {
                        continue;
                    } else {
                        continue;
                    }
                } else if (src.startsWith('app://')) {
                    try {
                        const url = new URL(src);
                        if (url.hostname === 'local') {
                            const fsPath = decodeURIComponent(url.pathname).replace(/\\/g, '/');
                            if (basePath && fsPath.startsWith(basePath + '/')) {
                                vaultPath = fsPath.slice(basePath.length + 1);
                            } else {
                                continue;
                            }
                        } else {
                            continue;
                        }
                    } catch {
                        continue;
                    }
                } else if (src.startsWith('/')) {
                    vaultPath = src.slice(1);
                } else {
                    vaultPath = sourceDir + src;
                }

                vaultPath = this.normalizePath(vaultPath);

                const imgFile = this.app.vault.getAbstractFileByPath(vaultPath);
                if (!(imgFile instanceof TFile)) continue;

                const data = await this.app.vault.readBinary(imgFile);
                const ext = imgFile.extension.toLowerCase();
                const mime = this.getMimeType(ext);
                const base64 = this.arrayBufferToBase64(data);
                img.src = `data:${mime};base64,${base64}`;
            } catch {
                // Leave image untouched if resolution fails
            }
        }
    }

    private normalizePath(p: string): string {
        const parts = p.split('/');
        const resolved: string[] = [];
        for (const part of parts) {
            if (part === '..') {
                resolved.pop();
            } else if (part !== '.' && part !== '') {
                resolved.push(part);
            }
        }
        // Decode any remaining URL-encoded characters
        try {
            return decodeURIComponent(resolved.join('/'));
        } catch {
            return resolved.join('/');
        }
    }

    private getMimeType(ext: string): string {
        const mimes: Record<string, string> = {
            png: 'image/png',
            jpg: 'image/jpeg',
            jpeg: 'image/jpeg',
            gif: 'image/gif',
            svg: 'image/svg+xml',
            webp: 'image/webp',
            bmp: 'image/bmp',
        };
        return mimes[ext] || 'image/png';
    }

    private arrayBufferToBase64(buffer: ArrayBuffer): string {
        const bytes = new Uint8Array(buffer);
        let binary = '';
        for (let i = 0; i < bytes.byteLength; i++) {
            binary += String.fromCharCode(bytes[i]);
        }
        return btoa(binary);
    }

    private async waitForAsyncContent(container: HTMLElement): Promise<void> {
        const images = Array.from(container.querySelectorAll('img'));
        const imageLoads = images.map((img) => {
            if (img.complete && img.naturalWidth > 0) return Promise.resolve();
            return Promise.race([
                new Promise<void>((resolve) => {
                    img.addEventListener('load', () => resolve(), { once: true });
                    img.addEventListener('error', () => resolve(), { once: true });
                }),
                new Promise<void>((resolve) => setTimeout(resolve, 8000)),
            ]);
        });

        await Promise.allSettled(imageLoads);
        await new Promise((r) => setTimeout(r, 100));
    }
}

class ContinuousPDFSettingTab extends PluginSettingTab {
    plugin: ContinuousPDFPlugin;

    constructor(app: App, plugin: ContinuousPDFPlugin) {
        super(app, plugin);
        this.plugin = plugin;
    }

    display() {
        const { containerEl } = this;
        containerEl.empty();
        containerEl.createEl('h2', { text: 'Continuous PDF Export' });

        new Setting(containerEl)
            .setName('Export width (px)')
            .setDesc('Content width in pixels. Larger values produce wider pages (400–2000).')
            .addText((text) =>
                text
                    .setValue(String(this.plugin.settings.exportWidth))
                    .onChange(async (value) => {
                        const n = parseInt(value, 10);
                        if (!isNaN(n) && n >= 400 && n <= 2000) {
                            this.plugin.settings.exportWidth = n;
                            await this.plugin.saveSettings();
                        }
                    }),
            );

        new Setting(containerEl)
            .setName('Default export folder')
            .setDesc(
                'Folder path relative to vault root. Leave empty to use the note\'s folder. Also used as the starting directory in the save dialog.',
            )
            .addText((text) =>
                text
                    .setValue(this.plugin.settings.exportFolder)
                    .setPlaceholder('e.g. exports/pdf')
                    .onChange(async (value) => {
                        this.plugin.settings.exportFolder = value.trim();
                        await this.plugin.saveSettings();
                    }),
            );

        new Setting(containerEl)
            .setName('Show ribbon icon')
            .setDesc('Display the export button in the left sidebar ribbon.')
            .addToggle((toggle) =>
                toggle
                    .setValue(this.plugin.settings.showRibbonIcon)
                    .onChange(async (value) => {
                        this.plugin.settings.showRibbonIcon = value;
                        await this.plugin.saveSettings();
                    }),
            );
    }
}
