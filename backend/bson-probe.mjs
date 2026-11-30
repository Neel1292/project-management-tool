// Temporary probe: how does the driver serialize `undefined` fields?
import { MongoClient } from "mongodb";

const client = await MongoClient.connect("mongodb://127.0.0.1:27017");
const db = client.db("worksphere_bson_probe");
const col = db.collection("t");
await col.deleteMany({});

await col.insertOne({ a: 1, b: undefined, c: "x" });
const afterInsert = await col.findOne({});
console.log("insert keys:", Object.keys(afterInsert), JSON.stringify(afterInsert));

await col.replaceOne({ _id: afterInsert._id }, { a: 2, b: undefined, d: undefined, c: "y" });
const afterReplace = await col.findOne({});
console.log("replace keys:", Object.keys(afterReplace), JSON.stringify(afterReplace));

await col.updateOne({ _id: afterInsert._id }, { $set: { e: undefined } });
const afterSet = await col.findOne({});
console.log("set keys:", Object.keys(afterSet), JSON.stringify(afterSet));

await db.dropDatabase();
await client.close();
