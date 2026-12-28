import test from "node:test";
import assert from "node:assert/strict";
import { deliveryModeTabs } from "./delivery-modes";

test("product tabs put own-account recharges first and never rank an unknown mode",()=>{
 const tabs=deliveryModeTabs([
  {mode:"finished_account",total:8384,available:4888,lowest:"16.000000"},
  {mode:"shared_account",total:20,available:5,lowest:"3"},
  {mode:"recharge",total:924,available:842,lowest:"107.94"},
  {mode:"redeem_code",total:300,available:200,lowest:null},
  {mode:"not_a_mode",total:3,available:3,lowest:"1"},
  {mode:"team_seat",total:0,available:0,lowest:null},
 ]);
 assert.deepEqual(tabs.map(t=>t.mode),["recharge","finished_account","redeem_code","shared_account"]);
 assert.equal(tabs[0]!.note,"充到你自己的账号");assert.equal(tabs[0]!.lowestCny,107.94);
 assert.equal(tabs[1]!.note,"别人建好的账号");assert.equal(tabs[2]!.lowestCny,null);
});
