/**
 * Cloudinary Image Upload & Pre-Upload Sharp Compression Service
 * Uploads Sharp-reencoded WebP images to Cloudinary when configured,
 * with MongoDB (UploadedImage) fallback when Cloudinary is not configured.
 */
const crypto = require('crypto');
const cloudinary = require('cloudinary').v2;
const sharp = require('sharp');
const UploadedImage = require('../models/UploadedImage');

const saveToDatabase = async (compressedBuffer, info, folder = 'services', uploadedBy = null) => {
  const imageId = `img_${crypto.randomBytes(16).toString('hex')}.webp`;

  await UploadedImage.create({
    imageId,
    folder,
    mimeType: 'image/webp',
    data: compressedBuffer,
    width: info.width || 0,
    height: info.height || 0,
    bytes: compressedBuffer.length,
    uploadedBy
  });

  return {
    url: `/api/v1/upload/file/${imageId}`,
    publicId: imageId,
    width: info.width || 0,
    height: info.height || 0,
    format: 'webp',
    bytes: compressedBuffer.length
  };
};

/**
 * Compress image buffer using Sharp and upload to Cloudinary (or MongoDB fallback)
 * @param {Buffer} fileBuffer - Input image raw buffer from Multer
 * @param {String} folder - Target directory ('services' | 'gallery' | 'profiles' | 'branches')
 * @param {String|null} uploadedBy - Authenticated user ID
 * @returns {Promise<Object>} Object containing url, publicId, dimensions, format, and bytes
 */
const compressAndUploadImage = async (fileBuffer, folder = 'services', uploadedBy = null) => {
  const { data: compressedBuffer, info } = await sharp(fileBuffer)
    .rotate()
    .resize({ width: 1200, withoutEnlargement: true })
    .webp({ quality: 82, effort: 4 })
    .toBuffer({ resolveWithObject: true });

  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;

  if (cloudName && apiKey && apiSecret && process.env.NODE_ENV !== 'test') {
    cloudinary.config({
      cloud_name: cloudName,
      api_key: apiKey,
      api_secret: apiSecret
    });

    try {
      const result = await new Promise((resolve, reject) => {
        const uploadStream = cloudinary.uploader.upload_stream(
          {
            folder: `spy_salon/${folder}`,
            resource_type: 'image',
            format: 'webp'
          },
          (error, res) => {
            if (error) return reject(error);
            resolve(res);
          }
        );
        uploadStream.end(compressedBuffer);
      });

      const dbRecord = await UploadedImage.create({
        imageId: result.public_id,
        cloudinaryUrl: result.secure_url,
        folder,
        mimeType: 'image/webp',
        data: compressedBuffer,
        width: result.width || info.width || 0,
        height: result.height || info.height || 0,
        bytes: result.bytes || compressedBuffer.length,
        uploadedBy
      });

      return {
        url: result.secure_url,
        dbUrl: `/api/v1/upload/file/${dbRecord.imageId}`,
        publicId: result.public_id,
        width: result.width || info.width || 0,
        height: result.height || info.height || 0,
        format: result.format || 'webp',
        bytes: result.bytes || compressedBuffer.length
      };
    } catch (cloudErr) {
      console.warn('[CloudinaryService] Cloudinary upload failed, falling back to MongoDB:', cloudErr?.message || cloudErr);
    }
  }

  return await saveToDatabase(compressedBuffer, info, folder, uploadedBy);
};

/**
 * Delete image from Cloudinary and MongoDB
 */
const deleteCloudinaryImage = async (publicId) => {
  if (!publicId) return { result: 'ok' };
  if (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET) {
    try {
      cloudinary.config({
        cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
        api_key: process.env.CLOUDINARY_API_KEY,
        api_secret: process.env.CLOUDINARY_API_SECRET
      });
      await cloudinary.uploader.destroy(publicId);
    } catch (_) {}
  }
  await UploadedImage.deleteOne({ imageId: publicId });
  return { result: 'ok' };
};

module.exports = {
  compressAndUploadImage,
  deleteCloudinaryImage
};
