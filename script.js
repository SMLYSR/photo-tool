class PhotoTool {
    constructor() {
        this.images = [];
        this.settings = {
            aspectRatio: 'original',
            outputSize: 'original',
            borderStyle: 'polaroid',
            borderSize: 5,
            bgColor: '#ffffff'
        };

        // Inline Worker Code
        const workerCode = `
const sizeMap = {
    '3': { w: 2102, h: 1417 },
    '4': { w: 2362, h: 1795 },
    '5': { w: 3000, h: 2102 },
    '6': { w: 3591, h: 2410 },
    '7': { w: 4205, h: 3000 },
    '9': { w: 5386, h: 3591 }
};

const thumbnailCache = new Map(); // id -> ImageBitmap

self.onmessage = async function(e) {
    const { type, id, file, imageBitmap, settings, rotation, cardRotation, isCropped, croppedImageBitmap } = e.data;

    try {
        if (type === 'init') {
            // Create thumbnail and cache it
            // Try to use resizeWidth for performance, fallback if needed (though standard in workers)
            let bitmap;
            try {
                bitmap = await createImageBitmap(file, { resizeWidth: 400 });
            } catch (err) {
                // Fallback for browsers not supporting options
                bitmap = await createImageBitmap(file);
            }
            
            thumbnailCache.set(id, bitmap);
            
            // Process immediately for preview
            const { blob, width, height } = await processImage({
                imageBitmap: bitmap,
                settings,
                rotation: 0, 
                cardRotation: 0,
                isCropped: false
            });
            self.postMessage({ type: 'success', id, blob, width, height });
        }
        else if (type === 'process_thumbnail') {
            const bitmap = thumbnailCache.get(id);
            if (!bitmap) {
                // If cache missing (shouldn't happen), try to recover if file provided, else error
                throw new Error('Thumbnail not found');
            }
            
            const { blob, width, height } = await processImage({
                imageBitmap: bitmap,
                settings,
                rotation,
                cardRotation,
                isCropped,
                croppedImageBitmap
            });
            self.postMessage({ type: 'success', id, blob, width, height });
        }
        else if (type === 'process_full') {
            // For export or high-res modal preview
            let bitmap = null;
            
            // Optimization: If we have a cropped bitmap, use it directly to avoid decoding full image
            if (isCropped && croppedImageBitmap) {
                 // bitmap remains null, processImage will use croppedImageBitmap
            } else {
                if (imageBitmap) {
                    bitmap = imageBitmap;
                } else {
                    try {
                        bitmap = await createImageBitmap(file);
                    } catch (e) {
                        throw new Error('The source image could not be decoded: ' + e.message);
                    }
                }
            }
            
            const { blob, width, height } = await processImage({
                imageBitmap: bitmap,
                settings,
                rotation,
                cardRotation,
                isCropped,
                croppedImageBitmap
            });
            self.postMessage({ type: 'success', id, blob, width, height });
        }
    } catch (error) {
        self.postMessage({ type: 'error', id, error: error.message });
    }
};

async function processImage({ imageBitmap, settings, rotation, cardRotation, isCropped, croppedImageBitmap }) {
    let img = isCropped && croppedImageBitmap ? croppedImageBitmap : imageBitmap;
    let imgRotation = isCropped ? 0 : (rotation || 0);
    
    const effImgW = (imgRotation % 180 !== 0) ? img.height : img.width;
    const effImgH = (imgRotation % 180 !== 0) ? img.width : img.height;

    let finalWidth, finalHeight;
    let imageX, imageY, imageW, imageH;

    const borderFactor = settings.borderSize / 100;
    const bottomBorderMult = settings.borderStyle === 'polaroid' ? 3.5 : 1;

    if (settings.outputSize !== 'original') {
        const targetDim = sizeMap[settings.outputSize];
        const imgIsLandscape = effImgW > effImgH;
        const targetIsLandscape = targetDim.w > targetDim.h;

        let baseWidth, baseHeight;
        if (imgIsLandscape !== targetIsLandscape) {
            baseWidth = targetDim.h;
            baseHeight = targetDim.w;
        } else {
            baseWidth = targetDim.w;
            baseHeight = targetDim.h;
        }

        // Calculate Base Available Area (to determine scale)
        const minBaseDim = Math.min(baseWidth, baseHeight);
        const baseBorderPx = Math.round(minBaseDim * borderFactor);
        const baseAvailW = baseWidth - (baseBorderPx * 2);
        const baseAvailH = baseHeight - (baseBorderPx + baseBorderPx * bottomBorderMult);

        // Determine Scale Factor to ensure Original Image fits without downscaling
        // We only scale UP if the image is larger than the base available area.
        // We do NOT scale down (scale remains at least 1.0).
        const scaleW = effImgW / baseAvailW;
        const scaleH = effImgH / baseAvailH;
        const scale = Math.max(scaleW, scaleH, 1.0);

        finalWidth = Math.ceil(baseWidth * scale);
        finalHeight = Math.ceil(baseHeight * scale);

        // Recalculate layout with final dimensions
        const minDim = Math.min(finalWidth, finalHeight);
        const borderPx = Math.round(minDim * borderFactor);

        const availW = finalWidth - (borderPx * 2);
        const availH = finalHeight - (borderPx + borderPx * bottomBorderMult);

        const availRatio = availW / availH;
        const imgRatio = effImgW / effImgH;

        if (imgRatio > availRatio) {
            imageW = availW;
            imageH = imageW / imgRatio;
        } else {
            imageH = availH;
            imageW = imageH * imgRatio;
        }

        imageX = borderPx + (availW - imageW) / 2;
        imageY = borderPx + (availH - imageH) / 2;

    } else if (settings.aspectRatio === 'original') {
        const minDim = Math.min(effImgW, effImgH);
        const borderPx = Math.round(minDim * borderFactor);

        finalWidth = effImgW + (borderPx * 2);
        finalHeight = effImgH + borderPx + (borderPx * bottomBorderMult);

        imageX = borderPx;
        imageY = borderPx;
        imageW = effImgW;
        imageH = effImgH;

    } else {
        const [rw, rh] = settings.aspectRatio.split(':').map(Number);
        const targetRatio = rw / rh;

        const minDim = Math.min(effImgW, effImgH);
        const borderPx = Math.round(minDim * borderFactor);

        const reqW = effImgW + (borderPx * 2);
        const reqH = effImgH + borderPx + (borderPx * bottomBorderMult);
        const reqRatio = reqW / reqH;

        if (targetRatio > reqRatio) {
            finalHeight = reqH;
            finalWidth = finalHeight * targetRatio;
        } else {
            finalWidth = reqW;
            finalHeight = finalWidth / targetRatio;
        }

        imageX = (finalWidth - effImgW) / 2;

        if (settings.borderStyle === 'polaroid') {
            imageY = borderPx;
        } else {
            imageY = (finalHeight - effImgH) / 2;
        }

        imageW = effImgW;
        imageH = effImgH;
    }

    const isCardRotated = (cardRotation || 0) % 180 !== 0;
    const canvasWidth = isCardRotated ? finalHeight : finalWidth;
    const canvasHeight = isCardRotated ? finalWidth : finalHeight;

    const canvas = new OffscreenCanvas(canvasWidth, canvasHeight);
    const ctx = canvas.getContext('2d');

    // Fill Background
    ctx.fillStyle = settings.bgColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.save();

    // Card Rotation
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((cardRotation || 0) * Math.PI / 180);
    ctx.translate(-finalWidth / 2, -finalHeight / 2);

    // Image Rotation & Drawing
    ctx.save();
    ctx.translate(imageX + imageW / 2, imageY + imageH / 2);
    ctx.rotate(imgRotation * Math.PI / 180);

    let drawW, drawH;
    if (imgRotation % 180 !== 0) {
        drawW = imageH;
        drawH = imageW;
    } else {
        drawW = imageW;
        drawH = imageH;
    }

    ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();

    ctx.restore();

    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 1.0 });
    return { blob, width: canvasWidth, height: canvasHeight };
}
`;
        const blob = new Blob([workerCode], { type: 'application/javascript' });
        this.worker = new Worker(URL.createObjectURL(blob));
        this.worker.onmessage = this.handleWorkerMessage.bind(this);
        this.pendingExports = new Map();

        this.editingId = null;
        this.cropper = null;
        this.initElements();
        this.initListeners();
        this.initModalListeners();
        this.initDownloadModalListeners();
    }

    initElements() {
        this.fileInput = document.getElementById('fileInput');
        this.uploadBtn = document.getElementById('uploadBtn');
        this.dropZone = document.getElementById('dropZone');
        this.gallery = document.getElementById('gallery');
        this.emptyState = document.getElementById('emptyState');
        this.downloadAllBtn = document.getElementById('downloadAllBtn');
        this.clearAllBtn = document.getElementById('clearAllBtn');

        this.aspectInputs = document.getElementsByName('aspect');
        this.aspectControl = document.getElementById('aspectControl');
        this.outputSizeSelect = document.getElementById('outputSize');
        this.styleInputs = document.getElementsByName('style');
        this.borderSizeInput = document.getElementById('borderSize');
        this.borderSizeVal = document.getElementById('borderSizeVal');
        this.bgColorInput = document.getElementById('bgColor');

        this.modal = document.getElementById('editModal');
        this.closeModalBtn = document.getElementById('closeModal');
        this.saveModalBtn = document.getElementById('saveModalBtn');
        this.modalPreviewImg = document.getElementById('modalPreviewImg');

        // Modal Canvas Size Display
        this.modalCanvasSize = document.getElementById('modalCanvasSize');

        this.modalControls = document.querySelector('.modal-controls:not(#cropControls)');
        this.cropControls = document.getElementById('cropControls');

        this.modalOutputSize = document.getElementById('modalOutputSize');
        this.modalAspectInputs = document.getElementsByName('modalAspect');
        this.modalAspectControl = document.getElementById('modalAspectControl');
        this.modalStyleInputs = document.getElementsByName('modalStyle');
        this.modalBorderSize = document.getElementById('modalBorderSize');
        this.modalBorderSizeVal = document.getElementById('modalBorderSizeVal');
        this.rotateImgBtn = document.getElementById('rotateImgBtn');
        this.rotateCardBtn = document.getElementById('rotateCardBtn');

        this.startCropBtn = document.getElementById('startCropBtn');
        this.applyCropBtn = document.getElementById('applyCropBtn');
        this.cancelCropBtn = document.getElementById('cancelCropBtn');

        this.downloadModal = document.getElementById('downloadModal');
        this.closeDownloadModalBtn = document.getElementById('closeDownloadModal');
        this.confirmDownloadBtn = document.getElementById('confirmDownloadBtn');
        this.filenameInput = document.getElementById('filenameInput');
        this.renameFilesCheck = document.getElementById('renameFilesCheck');

        this.progressModal = document.getElementById('progressModal');
        this.progressBar = document.getElementById('progressBar');
        this.progressText = document.getElementById('progressText');

        // EXIF Elements
        this.exifSection = document.getElementById('exifSection');
        this.exifModel = document.getElementById('exifModel');
        this.exifParamList = document.getElementById('exifParamList');

        this.polaroidAnim = document.getElementById('polaroidAnim');
        this.animPrintedPhoto = document.getElementById('animPrintedPhoto');
        this.printedPhotoContainer = document.querySelector('.printed-photo-container');

        // Crop Preview Elements
        this.cropLivePreview = document.getElementById('cropLivePreview');
        this.cropLivePreviewPlaceholder = document.getElementById('cropLivePreviewPlaceholder');
    }

    initListeners() {
        this.fileInput.addEventListener('change', (e) => this.handleFiles(e.target.files));

        this.dropZone.addEventListener('dragover', (e) => {
            e.preventDefault();
            this.dropZone.classList.add('drag-over');
        });
        this.dropZone.addEventListener('dragleave', () => {
            this.dropZone.classList.remove('drag-over');
        });
        this.dropZone.addEventListener('drop', (e) => {
            e.preventDefault();
            this.dropZone.classList.remove('drag-over');
            this.handleFiles(e.dataTransfer.files);
        });

        this.borderSizeInput.addEventListener('input', (e) => {
            this.settings.borderSize = parseInt(e.target.value);
            this.borderSizeVal.textContent = this.settings.borderSize;
            this.updateAllPreviews();
        });

        this.bgColorInput.addEventListener('input', (e) => {
            this.settings.bgColor = e.target.value;
            this.updateAllPreviews();
        });

        this.aspectInputs.forEach(input => {
            input.addEventListener('change', (e) => {
                this.settings.aspectRatio = e.target.value;
                this.updateAllPreviews();
            });
        });

        this.outputSizeSelect.addEventListener('change', (e) => {
            this.settings.outputSize = e.target.value;
            this.toggleAspectControl(this.settings.outputSize, this.aspectControl);
            this.updateAllPreviews();
        });

        this.styleInputs.forEach(input => {
            input.addEventListener('change', (e) => {
                this.settings.borderStyle = e.target.value;
                this.updateAllPreviews();
            });
        });



        this.downloadAllBtn.addEventListener('click', () => this.openDownloadModal());
        this.clearAllBtn.addEventListener('click', () => this.clearAll());

        // Prevent accidental close
        window.addEventListener('beforeunload', (e) => {
            if (this.images.length > 0) {
                e.preventDefault();
                e.returnValue = '';
            }
        });
    }

    initModalListeners() {
        this.closeModalBtn.addEventListener('click', () => this.closeModal());
        this.saveModalBtn.addEventListener('click', () => this.saveModal());

        this.modalOutputSize.addEventListener('change', (e) => {
            this.toggleAspectControl(e.target.value, this.modalAspectControl);
            this.updateModalPreview();
        });

        this.modalAspectInputs.forEach(input => {
            input.addEventListener('change', () => this.updateModalPreview());
        });

        this.modalStyleInputs.forEach(input => {
            input.addEventListener('change', () => this.updateModalPreview());
        });

        this.modalBorderSize.addEventListener('input', (e) => {
            this.modalBorderSizeVal.textContent = e.target.value;
            this.updateModalPreview();
        });

        this.rotateImgBtn.addEventListener('click', () => {
            if (this.editingId) {
                const imgData = this.images.find(img => img.id === this.editingId);
                if (imgData.isCropped) {
                    if (confirm("旋转原图将重置裁切区域，是否继续？")) {
                        imgData.isCropped = false;
                        imgData.croppedBitmap = null;
                        imgData.rotation = (imgData.rotation + 90) % 360;
                        this.updateModalPreview();
                    }
                } else {
                    imgData.rotation = (imgData.rotation + 90) % 360;
                    this.updateModalPreview();
                }
            }
        });

        this.rotateCardBtn.addEventListener('click', () => {
            if (this.editingId) {
                const imgData = this.images.find(img => img.id === this.editingId);
                imgData.cardRotation = (imgData.cardRotation + 90) % 360;
                this.updateModalPreview();
            }
        });

        this.startCropBtn.addEventListener('click', () => this.startCrop());
        this.applyCropBtn.addEventListener('click', () => this.applyCrop());
        this.cancelCropBtn.addEventListener('click', () => this.cancelCrop());
    }

    initDownloadModalListeners() {
        this.closeDownloadModalBtn.addEventListener('click', () => {
            this.downloadModal.classList.remove('active');
        });
        this.confirmDownloadBtn.addEventListener('click', () => {
            const filename = this.filenameInput.value.trim() || 'photos';
            const renameFiles = this.renameFilesCheck.checked;
            this.downloadAll(filename, renameFiles);
            this.downloadModal.classList.remove('active');
        });
    }

    handleWorkerMessage(e) {
        const { type, id, blob, width, height, error } = e.data;

        if (type === 'error') {
            console.error(`Worker error for ${id}:`, error);
            if (this.pendingExports.has(id)) {
                const { reject } = this.pendingExports.get(id);
                reject(new Error(error));
                this.pendingExports.delete(id);
            }
            return;
        }

        if (type === 'success') {
            if (id && id.endsWith('-modal')) {
                // Modal Preview Update
                const url = URL.createObjectURL(blob);
                if (this.modalPreviewImg) {
                    if (this.modalPreviewImg.src && this.modalPreviewImg.src.startsWith('blob:')) {
                        URL.revokeObjectURL(this.modalPreviewImg.src);
                    }
                    this.modalPreviewImg.src = url;
                }
                // Update Modal Canvas Size Display
                if (this.modalCanvasSize && width && height) {
                    this.modalCanvasSize.textContent = `${Math.round(width)} x ${Math.round(height)} px`;
                }
            } else if (id && id.endsWith('-anim')) {
                // Animation Start
                const realId = id.replace('-anim', '');
                this.startAnimation(realId, blob);
            } else if (id && id.endsWith('-crop-preview')) {
                // Crop Live Preview Update
                const url = URL.createObjectURL(blob);
                if (this.cropLivePreview) {
                    if (this.cropLivePreview.src && this.cropLivePreview.src.startsWith('blob:')) {
                        URL.revokeObjectURL(this.cropLivePreview.src);
                    }
                    this.cropLivePreview.src = url;
                    this.cropLivePreview.style.display = 'block';
                    if (this.cropLivePreviewPlaceholder) {
                        this.cropLivePreviewPlaceholder.style.display = 'none';
                    }
                }
            } else if (this.pendingExports.has(id)) {
                // Export Job
                const { resolve } = this.pendingExports.get(id);
                resolve(blob);
                this.pendingExports.delete(id);
            } else {
                // Gallery Preview Update
                const url = URL.createObjectURL(blob);
                const imgEl = document.getElementById(`img-${id}`);
                if (imgEl) {
                    if (imgEl.src && imgEl.src.startsWith('blob:')) {
                        URL.revokeObjectURL(imgEl.src);
                    }
                    imgEl.src = url;
                    const infoEl = imgEl.nextElementSibling.querySelector('.size-info');
                    if (width && height) {
                        infoEl.textContent = `${Math.round(width)} x ${Math.round(height)} px`;
                    } else {
                        infoEl.textContent = '预览已更新';
                    }
                }
            }
        }
    }

    async handleFiles(fileList) {
        const files = Array.from(fileList).filter(file => file.type.startsWith('image/'));
        if (files.length === 0) return;

        this.emptyState.style.display = 'none';
        this.downloadAllBtn.disabled = false;

        // Show Progress Modal for Upload
        this.progressModal.classList.add('active');
        this.progressBar.style.width = '0%';
        this.progressText.textContent = `正在导入 0 / ${files.length}`;

        let processedCount = 0;

        for (const originalFile of files) {
            // Allow UI to update
            await new Promise(r => requestAnimationFrame(r));

            let file = originalFile;
            const isHeic = file.type === 'image/heic' || file.name.toLowerCase().endsWith('.heic');

            if (isHeic) {
                this.progressText.textContent = `正在转换 HEIC... ${file.name}`;
                try {
                    const blob = await heic2any({
                        blob: file,
                        toType: "image/jpeg",
                        quality: 1.0
                    });
                    // Create a new File object from the blob
                    file = new File([blob], file.name.replace(/\.heic$/i, ".jpg"), {
                        type: "image/jpeg",
                        lastModified: new Date().getTime()
                    });
                } catch (e) {
                    console.error("HEIC conversion failed", e);
                    // Skip this file or try to process as is (will likely fail later)
                    continue;
                }
            }

            const id = Date.now() + Math.random().toString(36).substr(2, 9);

            const imgData = {
                id,
                file,
                rotation: 0,
                cardRotation: 0,
                isCropped: false,
                croppedBitmap: null,
                settings: { ...this.settings },
                exif: null
            };
            this.images.push(imgData);
            this.createPreviewItem(id);

            // Extract EXIF sequentially to prevent OOM / Freeze
            try {
                // Note: heic2any might strip EXIF, or we might need to read from originalFile
                // For now, let's try reading from the converted JPEG (if heic2any preserves it)
                // or fall back to original file if needed. 
                // However, EXIF-js might not support HEIC directly.
                // Let's try reading from the converted file first.
                const exifData = await this.getExifData(file);
                imgData.exif = exifData;
            } catch (e) {
                console.warn('Failed to extract EXIF', e);
            }

            // Send to worker for initialization (thumbnail creation)
            this.worker.postMessage({
                type: 'init',
                id: id,
                file: file,
                settings: this.settings
            });

            processedCount++;
            const percent = (processedCount / files.length) * 100;
            this.progressBar.style.width = `${percent}%`;
            this.progressText.textContent = `正在导入 ${processedCount} / ${files.length}`;
        }

        // Hide Progress Modal after a short delay
        setTimeout(() => {
            this.progressModal.classList.remove('active');
        }, 500);
    }

    createPreviewItem(id) {
        const div = document.createElement('div');
        div.className = 'preview-item';
        div.id = `preview-${id}`;
        div.innerHTML = `
            <img id="img-${id}" src="" alt="Preview" onclick="app.openEditModal('${id}')" style="cursor: pointer" title="点击编辑">
            <div class="preview-info">
                <span class="size-info">处理中...</span>
                <div class="preview-actions">
                    <button class="action-btn edit-btn" onclick="app.openEditModal('${id}')" title="编辑">✎</button>
                    <button class="action-btn rotate-btn" onclick="app.quickRotate('${id}')" title="旋转卡片">↻</button>
                    <button class="action-btn remove-btn" onclick="app.removeImage('${id}')" title="移除">✕</button>
                </div>
            </div>
        `;
        this.gallery.appendChild(div);
    }

    clearAll() {
        if (this.images.length === 0) return;
        if (!confirm('确定要清空所有照片吗？此操作无法撤销。')) return;

        // Clear data
        this.images = [];

        // Clear UI
        this.gallery.innerHTML = '';
        this.fileInput.value = ''; // Reset file input to allow re-selecting same files

        // Reset State
        this.emptyState.style.display = 'flex';
        this.downloadAllBtn.disabled = true;

        // Optional: Clear worker cache if we implemented a clear message
        // For now, simple UI reset is sufficient
    }

    updateAllPreviews() {
        this.images.forEach(img => {
            img.settings = { ...this.settings };
            this.worker.postMessage({
                type: 'process_thumbnail',
                id: img.id,
                settings: img.settings,
                rotation: img.rotation,
                cardRotation: img.cardRotation,
                isCropped: img.isCropped,
                croppedImageBitmap: img.croppedBitmap
            });
        });
    }

    quickRotate(id) {
        const imgData = this.images.find(img => img.id === id);
        if (imgData) {
            imgData.cardRotation = (imgData.cardRotation + 90) % 360;
            this.worker.postMessage({
                type: 'process_thumbnail',
                id: imgData.id,
                settings: imgData.settings,
                rotation: imgData.rotation,
                cardRotation: imgData.cardRotation,
                isCropped: imgData.isCropped,
                croppedImageBitmap: imgData.croppedBitmap
            });
        }
    }

    openEditModal(id) {
        this.editingId = id;
        const imgData = this.images.find(img => img.id === id);
        if (!imgData) return;

        const s = imgData.settings;
        this.modalOutputSize.value = s.outputSize;
        this.toggleAspectControl(s.outputSize, this.modalAspectControl);

        this.setRadioValue(this.modalAspectInputs, s.aspectRatio);
        this.setRadioValue(this.modalStyleInputs, s.borderStyle);

        this.modalBorderSize.value = s.borderSize;
        this.modalBorderSizeVal.textContent = s.borderSize;

        this.modal.classList.add('active');
        this.updateModalPreview();

        // Update EXIF Info
        if (imgData.exif) {
            this.exifSection.style.display = 'block';
            const { model, make, fNumber, exposureTime, iso, focalLength, exposureBias } = imgData.exif;

            // Format Model
            let modelText = model || make || '未知相机';
            if (make && model && !model.includes(make)) {
                modelText = `${make} ${model}`;
            }
            this.exifModel.textContent = modelText;
            this.fitTextToContainer(this.exifModel);

            // Clear previous list
            this.exifParamList.innerHTML = '';

            const createItem = (label, value) => {
                const div = document.createElement('div');
                div.className = 'exif-list-item';
                div.innerHTML = `
                    <span class="exif-list-label">${label}</span>
                    <span class="exif-list-value">${value}</span>
                `;
                return div;
            };

            // 1. Shutter Speed
            if (exposureTime) {
                let val;
                if (exposureTime >= 1) {
                    val = `${exposureTime}s`;
                } else {
                    val = `1/${Math.round(1 / exposureTime)}s`;
                }
                this.exifParamList.appendChild(createItem('快门', val));
            }

            // 2. Aperture
            if (fNumber) {
                this.exifParamList.appendChild(createItem('光圈', `f/${fNumber}`));
            }

            // 3. ISO
            if (iso) {
                this.exifParamList.appendChild(createItem('感光度', `ISO${iso}`));
            }

            // 4. Exposure Bias
            if (exposureBias !== undefined && exposureBias !== null) {
                const val = parseFloat(exposureBias);
                if (!isNaN(val)) {
                    const sign = val > 0 ? '+' : '';
                    this.exifParamList.appendChild(createItem('曝光', `${sign}${val.toFixed(1)}EV`));
                }
            }

            // 5. Focal Length
            if (focalLength) {
                this.exifParamList.appendChild(createItem('焦距', `${focalLength}mm`));
            }

        } else {
            this.exifSection.style.display = 'none';
        }
    }

    fitTextToContainer(element) {
        // Reset classes
        element.classList.remove('text-scale-90', 'text-scale-80', 'text-scale-70', 'text-scale-60');

        // Check overflow
        if (element.scrollWidth > element.clientWidth) {
            element.classList.add('text-scale-90');
            if (element.scrollWidth > element.clientWidth) {
                element.classList.remove('text-scale-90');
                element.classList.add('text-scale-80');
                if (element.scrollWidth > element.clientWidth) {
                    element.classList.remove('text-scale-80');
                    element.classList.add('text-scale-70');
                    if (element.scrollWidth > element.clientWidth) {
                        element.classList.remove('text-scale-70');
                        element.classList.add('text-scale-60');
                    }
                }
            }
        }
    }

    getExifData(file) {
        return new Promise((resolve) => {
            // Timeout to prevent hanging forever
            const timer = setTimeout(() => {
                resolve(null);
            }, 3000);

            const reader = new FileReader();

            reader.onload = (e) => {
                const img = new Image();
                img.onload = () => {
                    clearTimeout(timer);
                    EXIF.getData(img, function () {
                        const make = EXIF.getTag(this, "Make");
                        const model = EXIF.getTag(this, "Model");
                        const fNumber = EXIF.getTag(this, "FNumber");
                        const exposureTime = EXIF.getTag(this, "ExposureTime");
                        const iso = EXIF.getTag(this, "ISOSpeedRatings");
                        const focalLength = EXIF.getTag(this, "FocalLength");
                        const exposureBias = EXIF.getTag(this, "ExposureBiasValue");
                        const dateTime = EXIF.getTag(this, "DateTimeOriginal");

                        resolve({
                            make,
                            model,
                            fNumber,
                            exposureTime,
                            iso,
                            focalLength,
                            exposureBias,
                            dateTime
                        });
                    });
                };
                img.onerror = () => {
                    clearTimeout(timer);
                    resolve(null);
                };
                img.src = e.target.result;
            };

            reader.onerror = () => {
                clearTimeout(timer);
                resolve(null);
            };

            reader.readAsDataURL(file);
        });
    }

    setRadioValue(radios, value) {
        radios.forEach(r => {
            r.checked = (r.value === value);
        });
    }

    getRadioValue(radios) {
        for (const r of radios) {
            if (r.checked) return r.value;
        }
        return null;
    }

    closeModal() {
        if (this.cropper) {
            this.cleanupCrop();
        }
        this.modal.classList.remove('active');
        this.editingId = null;
    }

    saveModal() {
        if (!this.editingId) return;
        const imgData = this.images.find(img => img.id === this.editingId);

        imgData.settings.outputSize = this.modalOutputSize.value;
        imgData.settings.aspectRatio = this.getRadioValue(this.modalAspectInputs);
        imgData.settings.borderStyle = this.getRadioValue(this.modalStyleInputs);
        imgData.settings.borderSize = parseInt(this.modalBorderSize.value);

        // Update thumbnail preview in gallery immediately (or in parallel)
        this.worker.postMessage({
            type: 'process_thumbnail',
            id: imgData.id,
            settings: imgData.settings,
            rotation: imgData.rotation,
            cardRotation: imgData.cardRotation,
            isCropped: imgData.isCropped,
            croppedImageBitmap: imgData.croppedBitmap
        });

        // Request full quality image for Animation
        this.worker.postMessage({
            type: 'process_full',
            id: `${imgData.id}-anim`,
            file: imgData.file,
            settings: imgData.settings,
            rotation: imgData.rotation,
            cardRotation: imgData.cardRotation,
            isCropped: imgData.isCropped,
            croppedImageBitmap: imgData.croppedBitmap
        });

        // Note: We do NOT close modal here immediately. 
        // We wait for the animation blob in handleWorkerMessage to start the sequence.
        // But to prevent double clicks, maybe disable the save button?
        // For now, let's just let the message handler close it.
    }

    startAnimation(id, blob) {
        const url = URL.createObjectURL(blob);

        // 1. Close Modal
        this.closeModal();

        // 2. Setup Animation
        if (this.animPrintedPhoto) {
            this.animPrintedPhoto.src = url;
            this.polaroidAnim.classList.remove('flying', 'zoomed');
            if (this.printedPhotoContainer) {
                this.printedPhotoContainer.style = '';
            }
            this.polaroidAnim.classList.add('active');

            // 3. Play Flash
            this.polaroidAnim.classList.add('anim-flash');

            // 4. Play Print (Slow)
            setTimeout(() => {
                this.polaroidAnim.classList.add('anim-printing');
            }, 500);

            // 5. Zoom Stage (After print finishes ~3s)
            setTimeout(() => {
                // Switch to fixed positioning for Zoom
                const rect = this.printedPhotoContainer.getBoundingClientRect();
                this.printedPhotoContainer.style.position = 'fixed';
                this.printedPhotoContainer.style.top = `${rect.top}px`;
                this.printedPhotoContainer.style.left = `${rect.left}px`;
                this.printedPhotoContainer.style.width = `${rect.width}px`;
                this.printedPhotoContainer.style.height = `${rect.height}px`;
                this.printedPhotoContainer.style.transform = 'none';

                // Trigger reflow
                void this.printedPhotoContainer.offsetWidth;

                // Apply Zoom Styles
                this.polaroidAnim.classList.add('zoomed');
                this.printedPhotoContainer.style.top = '50%';
                this.printedPhotoContainer.style.left = '50%';
                this.printedPhotoContainer.style.width = '300px'; // Larger width
                this.printedPhotoContainer.style.height = 'auto'; // Auto height
                this.printedPhotoContainer.style.transform = 'translate(-50%, -50%) scale(1.2)';

                // 6. Wait for user interaction to dismiss
                const dismissHandler = (e) => {
                    // Prevent accidental double clicks
                    e.stopPropagation();
                    e.preventDefault();

                    document.removeEventListener('click', dismissHandler);
                    document.removeEventListener('keydown', dismissHandler);

                    this.dismissAnimation(id);
                };

                // Add small delay before enabling dismiss to prevent accidental clicks
                setTimeout(() => {
                    document.addEventListener('click', dismissHandler, { once: true });
                    document.addEventListener('keydown', dismissHandler, { once: true });
                }, 500);

            }, 3500); // 500ms delay + 3000ms print
        }
    }

    dismissAnimation(id) {
        // 7. Fly to Preview
        const targetEl = document.getElementById(`img-${id}`);

        if (targetEl && this.printedPhotoContainer) {
            // 1. Capture Start Position (Zoomed State)
            const startRect = this.printedPhotoContainer.getBoundingClientRect();

            // 2. Capture Target Position
            const targetRect = targetEl.getBoundingClientRect();

            // 3. Prepare for transition:
            // Remove zoomed class to stop relying on CSS transforms/centering
            this.polaroidAnim.classList.remove('zoomed');

            // IMMEDIATELY set explicit pixel positions to match where it was visually
            // This prevents the "jump" when removing the 'zoomed' class
            this.printedPhotoContainer.style.position = 'fixed';
            this.printedPhotoContainer.style.transform = 'none'; // Clear scale/translate
            this.printedPhotoContainer.style.top = `${startRect.top}px`;
            this.printedPhotoContainer.style.left = `${startRect.left}px`;
            this.printedPhotoContainer.style.width = `${startRect.width}px`;
            this.printedPhotoContainer.style.height = `${startRect.height}px`;

            // 4. Force Reflow (flush CSS changes)
            void this.printedPhotoContainer.offsetWidth;

            // 5. Enable Transition & Set Target
            this.polaroidAnim.classList.add('flying');

            // Set final coordinates
            this.printedPhotoContainer.style.top = `${targetRect.top}px`;
            this.printedPhotoContainer.style.left = `${targetRect.left}px`;
            this.printedPhotoContainer.style.width = `${targetRect.width}px`;
            this.printedPhotoContainer.style.height = `${targetRect.height}px`;

            // Cleanup after flight
            setTimeout(() => {
                this.polaroidAnim.classList.remove('active', 'anim-flash', 'anim-printing', 'flying', 'zoomed');
                this.printedPhotoContainer.style = ''; // Reset
            }, 1200);
        } else {
            this.polaroidAnim.classList.remove('active', 'anim-flash', 'anim-printing', 'flying', 'zoomed');
            if (this.printedPhotoContainer) this.printedPhotoContainer.style = '';
        }
    }

    updateModalPreview() {
        if (!this.editingId) return;
        const imgData = this.images.find(img => img.id === this.editingId);

        const tempSettings = {
            outputSize: this.modalOutputSize.value,
            aspectRatio: this.getRadioValue(this.modalAspectInputs),
            borderStyle: this.getRadioValue(this.modalStyleInputs),
            borderSize: parseInt(this.modalBorderSize.value),
            bgColor: this.settings.bgColor
        };

        // For modal, we want high quality. Send file to worker.
        this.worker.postMessage({
            type: 'process_full',
            id: `${imgData.id}-modal`,
            file: imgData.file, // Worker will create bitmap from file
            settings: tempSettings,
            rotation: imgData.rotation,
            cardRotation: imgData.cardRotation,
            isCropped: imgData.isCropped,
            croppedImageBitmap: imgData.croppedBitmap
        });
    }

    startCrop() {
        if (!this.editingId) return;
        const imgData = this.images.find(img => img.id === this.editingId);

        this.modalControls.style.display = 'none';
        this.cropControls.style.display = 'flex';
        this.saveModalBtn.style.display = 'none';

        // Load full image for cropping
        const url = URL.createObjectURL(imgData.file);
        this.modalPreviewImg.src = url;

        if (this.cropper) {
            this.cropper.destroy();
        }

        this.cropper = new Cropper(this.modalPreviewImg, {
            viewMode: 1,
            dragMode: 'move',
            autoCropArea: 1,
            restore: false,
            guides: true,
            center: true,
            highlight: true,
            cropBoxMovable: true,
            cropBoxResizable: true,
            toggleDragModeOnDblclick: false,
            checkOrientation: true, // Let cropper handle EXIF
            crop: (event) => {
                // Debounce the preview update to avoid performance issues
                if (this.cropTimer) clearTimeout(this.cropTimer);
                this.cropTimer = setTimeout(() => {
                    this.updateCropPreview();
                }, 100);
            },
            ready: () => {
                // Only rotate if the user explicitly rotated it
                if (imgData.rotation !== 0) {
                    this.cropper.rotateTo(imgData.rotation);
                }
            }
        });
    }

    async updateCropPreview() {
        if (!this.cropper || !this.editingId) return;
        const imgData = this.images.find(img => img.id === this.editingId);

        // Get low-res crop for preview speed
        const canvas = this.cropper.getCroppedCanvas({
            width: 600, // Limit width for performance
            fillColor: '#ffffff',
            imageSmoothingEnabled: true,
            imageSmoothingQuality: 'medium',
        });

        if (canvas) {
            const croppedBitmap = await createImageBitmap(canvas);

            const tempSettings = {
                outputSize: this.modalOutputSize.value,
                aspectRatio: this.getRadioValue(this.modalAspectInputs),
                borderStyle: this.getRadioValue(this.modalStyleInputs),
                borderSize: parseInt(this.modalBorderSize.value),
                bgColor: this.settings.bgColor
            };

            // Send to worker for modal preview
            // Use a special ID for crop preview to target the side panel
            this.worker.postMessage({
                type: 'process_full',
                id: `${imgData.id}-crop-preview`,
                imageBitmap: croppedBitmap,
                settings: tempSettings,
                rotation: 0,
                cardRotation: imgData.cardRotation,
                isCropped: true,
                croppedImageBitmap: croppedBitmap
            });
        }
    }

    async applyCrop() {
        if (!this.cropper || !this.editingId) return;
        const imgData = this.images.find(img => img.id === this.editingId);

        const canvas = this.cropper.getCroppedCanvas({
            fillColor: '#ffffff',
            imageSmoothingEnabled: true,
            imageSmoothingQuality: 'high',
        });

        if (canvas) {
            // Convert canvas to ImageBitmap for worker
            imgData.croppedBitmap = await createImageBitmap(canvas);
            imgData.isCropped = true;
        }

        this.cleanupCrop();
        this.updateModalPreview();
    }

    cancelCrop() {
        this.cleanupCrop();
        this.updateModalPreview();
    }

    cleanupCrop() {
        if (this.cropper) {
            this.cropper.destroy();
            this.cropper = null;
        }

        this.modalControls.style.display = 'flex';
        this.cropControls.style.display = 'none';
        this.saveModalBtn.style.display = 'block';
    }

    toggleAspectControl(size, control) {
        if (size !== 'original') {
            control.classList.add('disabled-group');
        } else {
            control.classList.remove('disabled-group');
        }
    }

    removeImage(id) {
        this.images = this.images.filter(img => img.id !== id);
        document.getElementById(`preview-${id}`).remove();
        if (this.images.length === 0) {
            this.emptyState.style.display = 'block';
            this.downloadAllBtn.disabled = true;
        }
    }

    openDownloadModal() {
        if (this.images.length === 0) return;
        this.downloadModal.classList.add('active');
    }

    async downloadAll(filename, renameFiles) {
        if (this.images.length === 0) return;

        this.progressModal.classList.add('active');
        this.progressBar.style.width = '0%';
        this.progressText.textContent = `0 / ${this.images.length}`;

        const zip = new JSZip();
        let processedCount = 0;

        try {
            for (let i = 0; i < this.images.length; i++) {
                const imgData = this.images[i];

                try {
                    const p = new Promise((resolve, reject) => {
                        this.pendingExports.set(imgData.id, { resolve, reject });
                    });

                    // Send file to worker for full res processing
                    this.worker.postMessage({
                        type: 'process_full',
                        id: imgData.id,
                        file: imgData.file,
                        settings: imgData.settings,
                        rotation: imgData.rotation,
                        cardRotation: imgData.cardRotation,
                        isCropped: imgData.isCropped,
                        croppedImageBitmap: imgData.croppedBitmap
                    });

                    const blob = await p;

                    let name;
                    if (renameFiles) {
                        name = `${filename}_${i + 1}.jpg`;
                    } else {
                        const originalName = imgData.file.name.split('.')[0];
                        name = `processed_${originalName}.jpg`;
                    }
                    zip.file(name, blob);

                } catch (err) {
                    console.error(`Failed to process image ${i + 1}:`, err);
                    // Continue to next image
                }

                processedCount++;
                const percent = (processedCount / this.images.length) * 100;
                this.progressBar.style.width = `${percent}%`;
                this.progressText.textContent = `${processedCount} / ${this.images.length}`;
            }

            const content = await zip.generateAsync({ type: "blob" });
            saveAs(content, `${filename}.zip`);

            if (processedCount < this.images.length) {
                alert(`处理完成，但有 ${this.images.length - processedCount} 张图片失败，请检查控制台。`);
            }

        } catch (err) {
            console.error(err);
            alert('处理过程中发生严重错误');
        } finally {
            this.progressModal.classList.remove('active');
        }
    }
}

const app = new PhotoTool();
