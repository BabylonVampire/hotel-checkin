import { Injectable } from '@nestjs/common';
import { Tx } from '../common/db';
import { iso } from '../common/util';
import { Devices } from '../devices/devices';

// Блок «Ключи»: ключ открывает один номер и только до расчётного часа дня выезда.

@Injectable()
export class Keys {
  constructor(private devices: Devices) {}

  async issue(tx: Tx, stay: { id: number; to: Date }, room: { id: number; number: string }) {
    const validUntil = new Date(`${iso(stay.to)}T12:00:00`);
    const code = await this.devices.writeKey(room.number, validUntil);
    return tx.keyCard.create({ data: { stayId: stay.id, roomId: room.id, code, validUntil } });
  }

  async disableAll(tx: Tx, stayId: number) {
    for (const key of await tx.keyCard.findMany({ where: { stayId, disabledAt: null } })) {
      await this.devices.disableKey(key.code);
      await tx.keyCard.update({ where: { id: key.id }, data: { disabledAt: new Date() } });
    }
  }
}
