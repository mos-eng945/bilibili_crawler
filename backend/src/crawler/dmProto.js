/**
 * Bilibili 弹幕 Protobuf 解码器（纯 JS，无第三方依赖）。
 * 对应数据结构：
 * message DmSegMobileReply { repeated DanmakuElem elems = 1; }
 * message DanmakuElem {
 *   int64 id = 1;
 *   int64 progress = 2;
 *   int32 mode = 3;
 *   int32 fontsize = 4;
 *   uint32 color = 5;
 *   string midHash = 6;
 *   string content = 7;
 *   int64 ctime = 8;
 *   int32 weight = 9;
 *   string action = 10;
 *   int32 pool = 11;
 *   string idStr = 12;
 * }
 */

const utf8Decoder = new TextDecoder('utf-8')

/**
 * 读取无符号 Varint 并返回 BigInt 值与新偏移量。
 * @param {Uint8Array} bytes
 * @param {number} offset
 * @param {number} end
 * @returns {{ value: bigint, offset: number }}
 */
function readVarint(bytes, offset, end) {
  let result = 0n
  let shift = 0n
  let pos = offset

  while (pos < end) {
    const byte = bytes[pos]
    pos += 1
    result |= BigInt(byte & 0x7f) << shift
    if ((byte & 0x80) === 0) {
      return { value: result, offset: pos }
    }
    shift += 7n
    if (shift > 70n) {
      throw new Error('Protobuf varint 超长')
    }
  }

  throw new Error('Protobuf varint 意外截断')
}

/**
 * 把无符号 64 位 BigInt 转为有符号 int64 BigInt。
 * @param {bigint} value
 * @returns {bigint}
 */
function toSignedInt64(value) {
  const masked = BigInt.asUintN(64, value)
  if (masked >= (1n << 63n)) {
    return masked - (1n << 64n)
  }
  return masked
}

/**
 * 把无符号 BigInt 转为有符号 int32 数字。
 * @param {bigint} value
 * @returns {number}
 */
function toSignedInt32(value) {
  return Number(BigInt.asIntN(32, value))
}

/**
 * 跳过未识别字段。
 * @param {Uint8Array} bytes
 * @param {number} wireType
 * @param {number} offset
 * @param {number} end
 * @returns {number}
 */
function skipField(bytes, wireType, offset, end) {
  if (wireType === 0) {
    return readVarint(bytes, offset, end).offset
  }
  if (wireType === 1) {
    const next = offset + 8
    if (next > end) {
      throw new Error('Protobuf 64 位字段越界')
    }
    return next
  }
  if (wireType === 2) {
    const lenRes = readVarint(bytes, offset, end)
    const next = lenRes.offset + Number(lenRes.value)
    if (next > end) {
      throw new Error('Protobuf 变长字段越界')
    }
    return next
  }
  if (wireType === 5) {
    const next = offset + 4
    if (next > end) {
      throw new Error('Protobuf 32 位字段越界')
    }
    return next
  }
  throw new Error(`不支持的 Protobuf wireType: ${wireType}`)
}

/**
 * 解码单条 DanmakuElem 消息。
 * @param {Uint8Array} bytes
 * @param {number} start
 * @param {number} end
 */
function decodeDanmakuElem(bytes, start, end) {
  const elem = {
    id: 0n,
    progress: 0,
    mode: 0,
    fontsize: 0,
    color: 0,
    midHash: '',
    content: '',
    ctime: 0,
    weight: 0,
    action: '',
    pool: 0,
    idStr: '',
  }

  let offset = start
  while (offset < end) {
    const tagRes = readVarint(bytes, offset, end)
    offset = tagRes.offset
    const tag = Number(tagRes.value)
    const fieldNumber = tag >>> 3
    const wireType = tag & 0x07

    if (fieldNumber === 1 && wireType === 0) {
      const valRes = readVarint(bytes, offset, end)
      offset = valRes.offset
      elem.id = toSignedInt64(valRes.value)
    } else if (fieldNumber === 2 && wireType === 0) {
      const valRes = readVarint(bytes, offset, end)
      offset = valRes.offset
      elem.progress = Number(toSignedInt64(valRes.value))
    } else if (fieldNumber === 3 && wireType === 0) {
      const valRes = readVarint(bytes, offset, end)
      offset = valRes.offset
      elem.mode = toSignedInt32(valRes.value)
    } else if (fieldNumber === 4 && wireType === 0) {
      const valRes = readVarint(bytes, offset, end)
      offset = valRes.offset
      elem.fontsize = toSignedInt32(valRes.value)
    } else if (fieldNumber === 5 && wireType === 0) {
      const valRes = readVarint(bytes, offset, end)
      offset = valRes.offset
      elem.color = Number(BigInt.asUintN(32, valRes.value))
    } else if (fieldNumber === 6 && wireType === 2) {
      const lenRes = readVarint(bytes, offset, end)
      const strEnd = lenRes.offset + Number(lenRes.value)
      if (strEnd > end) {
        throw new Error('Protobuf midHash 字段越界')
      }
      elem.midHash = utf8Decoder.decode(bytes.subarray(lenRes.offset, strEnd))
      offset = strEnd
    } else if (fieldNumber === 7 && wireType === 2) {
      const lenRes = readVarint(bytes, offset, end)
      const strEnd = lenRes.offset + Number(lenRes.value)
      if (strEnd > end) {
        throw new Error('Protobuf content 字段越界')
      }
      elem.content = utf8Decoder.decode(bytes.subarray(lenRes.offset, strEnd))
      offset = strEnd
    } else if (fieldNumber === 8 && wireType === 0) {
      const valRes = readVarint(bytes, offset, end)
      offset = valRes.offset
      elem.ctime = Number(toSignedInt64(valRes.value))
    } else if (fieldNumber === 9 && wireType === 0) {
      const valRes = readVarint(bytes, offset, end)
      offset = valRes.offset
      elem.weight = toSignedInt32(valRes.value)
    } else if (fieldNumber === 10 && wireType === 2) {
      const lenRes = readVarint(bytes, offset, end)
      const strEnd = lenRes.offset + Number(lenRes.value)
      if (strEnd > end) {
        throw new Error('Protobuf action 字段越界')
      }
      elem.action = utf8Decoder.decode(bytes.subarray(lenRes.offset, strEnd))
      offset = strEnd
    } else if (fieldNumber === 11 && wireType === 0) {
      const valRes = readVarint(bytes, offset, end)
      offset = valRes.offset
      elem.pool = toSignedInt32(valRes.value)
    } else if (fieldNumber === 12 && wireType === 2) {
      const lenRes = readVarint(bytes, offset, end)
      const strEnd = lenRes.offset + Number(lenRes.value)
      if (strEnd > end) {
        throw new Error('Protobuf idStr 字段越界')
      }
      elem.idStr = utf8Decoder.decode(bytes.subarray(lenRes.offset, strEnd))
      offset = strEnd
    } else {
      offset = skipField(bytes, wireType, offset, end)
    }
  }

  return elem
}

/**
 * 解码 DmSegMobileReply 二进制数据，返回弹幕元素数组。
 * @param {Uint8Array | Buffer} rawBytes
 * @returns {Array<ReturnType<typeof decodeDanmakuElem>>}
 */
export function decodeDmSegMobileReply(rawBytes) {
  if (!rawBytes || rawBytes.byteLength === 0) {
    return []
  }

  let bytes
  if (rawBytes instanceof Uint8Array) {
    bytes = rawBytes
  } else {
    bytes = new Uint8Array(rawBytes)
  }

  const elems = []
  let offset = 0
  const end = bytes.byteLength

  while (offset < end) {
    const tagRes = readVarint(bytes, offset, end)
    offset = tagRes.offset
    const tag = Number(tagRes.value)
    const fieldNumber = tag >>> 3
    const wireType = tag & 0x07

    if (fieldNumber === 1 && wireType === 2) {
      const lenRes = readVarint(bytes, offset, end)
      const msgEnd = lenRes.offset + Number(lenRes.value)
      if (msgEnd > end) {
        throw new Error('Protobuf DanmakuElem 越界')
      }
      elems.push(decodeDanmakuElem(bytes, lenRes.offset, msgEnd))
      offset = msgEnd
    } else {
      offset = skipField(bytes, wireType, offset, end)
    }
  }

  return elems
}
