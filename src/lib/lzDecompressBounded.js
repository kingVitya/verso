const KEY_STR_URI_SAFE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-$'

const URI_SAFE_REVERSE = Object.create(null)
for (let i = 0; i < KEY_STR_URI_SAFE.length; i++) {
  URI_SAFE_REVERSE[KEY_STR_URI_SAFE.charAt(i)] = i
}

export class DecompressionLimitError extends RangeError {
  constructor(message = 'Decompressed data exceeds maximum allowed length') {
    super(message)
    this.name = 'DecompressionLimitError'
  }
}

/**
 * Bounded version of LZString.decompressFromEncodedURIComponent.
 * Aborts immediately with DecompressionLimitError before allocating output
 * if the decompressed string would exceed maxOutputLength characters.
 */
export function decompressUriBounded(input, maxOutputLength = 35000) {
  if (input == null) return ''
  if (input === '') return null

  const normalized = String(input).replace(/ /g, '+')
  const length = normalized.length
  const resetValue = 32
  let invalid = false

  const getNextValue = (index) => {
    if (index >= length) return 0
    const val = URI_SAFE_REVERSE[normalized.charAt(index)]
    if (val === undefined) {
      invalid = true
      return 0
    }
    return val
  }

  const readBits = (numBits, data) => {
    let bits = 0
    const maxpower = Math.pow(2, numBits)
    let power = 1
    while (power !== maxpower) {
      const resb = data.val & data.position
      data.position >>= 1
      if (data.position === 0) {
        data.position = resetValue
        data.val = getNextValue(data.index++)
        if (invalid) return null
      }
      bits |= (resb > 0 ? 1 : 0) * power
      power <<= 1
    }
    return bits
  }

  const dictionary = [0, 1, 2]
  let enlargeIn = 4
  let dictSize = 4
  let numBits = 3
  const result = []
  const data = { val: getNextValue(0), position: resetValue, index: 1 }
  if (invalid) return null

  const firstType = readBits(2, data)
  if (firstType === null) return null

  let firstChar
  if (firstType === 0) {
    const code = readBits(8, data)
    if (code === null) return null
    firstChar = String.fromCharCode(code)
  } else if (firstType === 1) {
    const code = readBits(16, data)
    if (code === null) return null
    firstChar = String.fromCharCode(code)
  } else if (firstType === 2) {
    return ''
  } else {
    return null
  }

  if (maxOutputLength < 1) {
    throw new DecompressionLimitError()
  }

  dictionary[3] = firstChar
  let w = firstChar
  result.push(firstChar)
  let outputLength = 1

  while (true) {
    if (data.index > length) {
      return ''
    }

    let c = readBits(numBits, data)
    if (c === null) return null

    if (c === 0) {
      const code = readBits(8, data)
      if (code === null) return null
      dictionary[dictSize++] = String.fromCharCode(code)
      c = dictSize - 1
      enlargeIn--
    } else if (c === 1) {
      const code = readBits(16, data)
      if (code === null) return null
      dictionary[dictSize++] = String.fromCharCode(code)
      c = dictSize - 1
      enlargeIn--
    } else if (c === 2) {
      return result.join('')
    }

    if (enlargeIn === 0) {
      enlargeIn = Math.pow(2, numBits)
      numBits++
    }

    let entry
    if (c >= 3 && c < dictSize && typeof dictionary[c] === 'string') {
      const candidate = dictionary[c]
      if (outputLength + candidate.length > maxOutputLength) {
        throw new DecompressionLimitError()
      }
      entry = candidate
    } else if (c === dictSize) {
      if (outputLength + w.length + 1 > maxOutputLength) {
        throw new DecompressionLimitError()
      }
      entry = w + w.charAt(0)
    } else {
      return null
    }

    result.push(entry)
    outputLength += entry.length

    dictionary[dictSize++] = w + entry.charAt(0)
    enlargeIn--
    w = entry

    if (enlargeIn === 0) {
      enlargeIn = Math.pow(2, numBits)
      numBits++
    }
  }
}

