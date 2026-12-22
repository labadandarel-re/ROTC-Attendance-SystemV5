// Accept photos in any aspect ratio and center-crop them to a square ID image.
export function photoFileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (!file || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      reject(new Error('Choose a JPG, PNG, or WEBP photo.'));
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      reject(new Error('Choose a photo smaller than 12 MB.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected photo.'));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error('The selected file is not a readable image.'));
      image.onload = () => {
        const sourceWidth = image.naturalWidth || image.width;
        const sourceHeight = image.naturalHeight || image.height;
        if (!sourceWidth || !sourceHeight || sourceWidth > 8000 || sourceHeight > 8000) {
          reject(new Error('The photo dimensions are not supported.'));
          return;
        }
        const side = 800;
        const cropSide = Math.min(sourceWidth, sourceHeight);
        const sourceX = (sourceWidth - cropSide) / 2;
        const sourceY = (sourceHeight - cropSide) / 2;
        const canvas = document.createElement('canvas');
        canvas.width = side;
        canvas.height = side;
        const context = canvas.getContext('2d');
        if (!context) {
          reject(new Error('This browser cannot process the selected photo.'));
          return;
        }
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, side, side);
        context.drawImage(image, sourceX, sourceY, cropSide, cropSide, 0, 0, side, side);
        try {
          resolve(canvas.toDataURL('image/jpeg', 0.9));
        } catch {
          reject(new Error('Could not prepare the cropped photo for upload.'));
        }
      };
      image.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}
