interface Bluetooth extends EventTarget {
  requestDevice(options: BluetoothRequestDeviceOptions): Promise<BluetoothDevice>
  getDevices(): Promise<BluetoothDevice[]>
}

interface BluetoothRequestDeviceOptions {
  filters?: Array<{
    services?: BluetoothServiceUUID[]
    name?: string
    namePrefix?: string
  }>
  acceptAllDevices?: boolean
  optionalServices?: BluetoothServiceUUID[]
}

type BluetoothServiceUUID = string | number
type BluetoothCharacteristicUUID = string | number

interface BluetoothRemoteGATTServer {
  connected: boolean
  connect(): Promise<BluetoothRemoteGATTServer>
  disconnect(): void
  getPrimaryService(service: BluetoothServiceUUID): Promise<BluetoothRemoteGATTService>
}

interface BluetoothRemoteGATTService {
  getCharacteristic(
    characteristic: BluetoothCharacteristicUUID
  ): Promise<BluetoothRemoteGATTCharacteristic>
}

interface BluetoothRemoteGATTCharacteristic extends EventTarget {
  value?: DataView
  readValue(): Promise<DataView>
  writeValueWithoutResponse(value: BufferSource): Promise<void>
  writeValue(value: BufferSource): Promise<void>
  startNotifications(): Promise<BluetoothRemoteGATTCharacteristic>
}

interface BluetoothDevice extends EventTarget {
  id: string
  name?: string
  gatt?: BluetoothRemoteGATTServer
}

interface Navigator {
  readonly bluetooth: Bluetooth
}
