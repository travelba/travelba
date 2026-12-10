import assert from "node:assert/strict";
import test from "node:test";
import { adminReturnTarget, applyAdminReturn } from "./admin-return";

test("la connexion agence revient sur le dossier, onglet compris", () => {
  const next = adminReturnTarget("/admin/boite", "?onglet=whatsapp&filtre=non-lus");
  assert.equal(next, "/admin/boite?onglet=whatsapp&filtre=non-lus");
  assert.deepEqual(applyAdminReturn(next), {
    pathname: "/admin/boite",
    search: "?onglet=whatsapp&filtre=non-lus",
  });
});

test("un next sans requête reste un chemin", () => {
  assert.equal(adminReturnTarget("/admin/reservations/stay-1", ""), "/admin/reservations/stay-1");
  assert.deepEqual(applyAdminReturn("/admin/reservations/stay-1"), {
    pathname: "/admin/reservations/stay-1",
    search: "",
  });
});

test("la page de connexion et une adresse externe ne deviennent pas la cible", () => {
  assert.equal(adminReturnTarget("/admin/login", "?next=/admin"), "/admin");
  assert.deepEqual(applyAdminReturn("https://evil.example/admin"), { pathname: "/admin", search: "" });
  assert.deepEqual(applyAdminReturn("//evil.example"), { pathname: "/admin", search: "" });
  assert.deepEqual(applyAdminReturn("/mon-compte"), { pathname: "/admin", search: "" });
});
