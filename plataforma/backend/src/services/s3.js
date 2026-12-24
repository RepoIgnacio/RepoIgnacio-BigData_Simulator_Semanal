'use strict';
const { S3Client, PutObjectCommand, HeadBucketCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { AppError } = require('../errors');

/** Traduce los errores habituales de AWS a mensajes que un estudiante pueda interpretar. */
function traducirErrorAws(err, contexto) {
  const nombre = err && (err.name || err.Code);
  const pistas = {
    NoSuchBucket: 'El bucket no existe. Revise la salida BucketName de la pila de CloudFormation.',
    AccessDenied: 'El rol de la instancia no tiene permiso para esa operación. Informe al docente sin modificar IAM.',
    CredentialsProviderError: 'La instancia no obtiene credenciales del rol del laboratorio (LabInstanceProfile).',
    ResourceNotFoundException: 'El recurso no existe. Compruebe el nombre y la región.',
  };
  const pista = pistas[nombre] || 'Revise la conexión con AWS y vuelva a intentar.';
  return new AppError(502, `${contexto}: ${nombre || 'error de AWS'}. ${pista}`, err && err.message);
}

class AlmacenS3 {
  constructor({ bucket, region, client } = {}) {
    this.bucket = bucket;
    this.region = region;
    this.client = client || new S3Client({
      region,
      // Solo para pruebas locales con MinIO u otro S3 compatible; en AWS no se define
      endpoint: process.env.AWS_ENDPOINT_URL_S3 || undefined,
      forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
    });
  }

  uri(key) {
    return `s3://${this.bucket}/${key}`;
  }

  async subir(key, cuerpo, contentType) {
    if (!this.bucket) throw new AppError(503, 'No hay bucket configurado (BUCKET_NAME).');
    try {
      await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: cuerpo, ContentType: contentType }));
    } catch (err) {
      throw traducirErrorAws(err, 'No se pudo escribir en S3');
    }
    return this.uri(key);
  }

  /** Elimina un objeto. Es un intento: si falta el permiso no interrumpe la operación. */
  async eliminar(key) {
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
      return true;
    } catch (_) {
      return false;
    }
  }

  /** Crea los "directorios" (objetos vacíos con / final) para que se vean en la consola de S3. */
  async crearCarpetas(prefijos, log = console) {
    for (const p of prefijos) {
      try {
        await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: p, Body: Buffer.alloc(0), ContentLength: 0 }));
      } catch (err) {
        log.warn(`No se pudo crear la carpeta ${p}: ${err.name || err.message}`);
        return false;
      }
    }
    return true;
  }

  async comprobar() {
    if (!this.bucket) return { ok: false, mensaje: 'BUCKET_NAME no configurado' };
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      return { ok: true };
    } catch (err) {
      return { ok: false, mensaje: `${err.name || 'error'}: ${err.message}` };
    }
  }
}

module.exports = { AlmacenS3, traducirErrorAws };
