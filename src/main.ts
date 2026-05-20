import {
    App,
    MarkdownView,
    Plugin,
    Notice,
    MarkdownRenderer,
    Component,
    PluginSettingTab,
    Setting,
} from 'obsidian';
import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';

const MM_PER_PX = 25.4 / 96;
const CANVAS_SCALE = 2;

interface ContinuousPDFSettings {
    exportWidth: number;
    showRibbonIcon: boolean;
}

const DEFAULT_SETTINGS: ContinuousPDFSettings = {
    exportWidth: 800,
    showRibbonIcon: true,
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
            container.className = 'continuous-pdf-export-container';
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

                const parentPath = file.parent?.path ?? '';
                const basePath = parentPath ? `${parentPath}/${file.basename}` : file.basename;

                let pdfPath = `${basePath}.pdf`;
                let counter = 1;
                while (this.app.vault.getAbstractFileByPath(pdfPath)) {
                    pdfPath = `${basePath} (${counter}).pdf`;
                    counter++;
                }

                const pdfData = pdf.output('arraybuffer');
                await this.app.vault.createBinary(pdfPath, pdfData);

                progressNotice.hide();
                new Notice(`PDF saved: ${pdfPath}`);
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
