'use strict';
const { KinesisClient, PutRecordsCommand, DescribeStreamSummaryCommand } = require('@aws-sdk/client-kinesis');
const { aMensaje } = require('./mensajes');

class PublicadorKinesis {
  constructor({ clientFactory } = {}) {
    this.clientFactory = clientFactory || ((region) => new KinesisClient({ region }));
    this.clientes = new Map();
  }

  _cliente(region) {
    if (!this.clientes.has(region)) this.clientes.set(region, this.clientFactory(region));
    return this.clientes.get(region);
  }

  /**
   * Publica eventos en el flujo. Cada registro termina en salto de línea, igual que el productor de la actividad,
   * y usa la tienda como clave de partición. Devuelve los ids confirmados y cuántos fallaron.
   */
  async publicar({ stream, region, eventos }) {
    const cliente = this._cliente(region);
    const confirmados = [];
    let fallidos = 0;
    let ultimoError = null;
    for (let i = 0; i < eventos.length; i += 500) {
      const lote = eventos.slice(i, i + 500);
      const Records = lote.map((e) => ({
        Data: Buffer.from(JSON.stringify(aMensaje(e)) + '\n', 'utf8'),
        PartitionKey: String(e.id_tienda || 'sin-tienda'),
      }));
      try {
        const r = await cliente.send(new PutRecordsCommand({ StreamName: stream, Records }));
        r.Records.forEach((res, idx) => {
          if (res.ErrorCode) {
            fallidos += 1;
            ultimoError = `${res.ErrorCode}: ${res.ErrorMessage || ''}`.trim();
          } else if (lote[idx].id !== undefined) {
            confirmados.push(lote[idx].id);
          }
        });
      } catch (err) {
        fallidos += lote.length;
        ultimoError = `${err.name || 'Error'}: ${err.message}`;
      }
    }
    return { confirmados, fallidos, ultimoError };
  }

  async estado({ stream, region }) {
    try {
      const r = await this._cliente(region).send(new DescribeStreamSummaryCommand({ StreamName: stream }));
      const d = r.StreamDescriptionSummary;
      return { existe: true, estado: d.StreamStatus, shards: d.OpenShardCount };
    } catch (err) {
      return { existe: false, error: `${err.name || 'Error'}: ${err.message}` };
    }
  }
}

module.exports = { PublicadorKinesis };
