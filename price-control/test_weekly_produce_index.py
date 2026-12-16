import unittest
from weekly_produce_index import product,build,deduplicate,freeze,totals,METHOD
def inv(dt,supplier,number,name,qty,total,unit="кг",version=1):
    return {"date":dt,"supplier":supplier,"invoice":number,"version":version,"items":[{"line":1,"name":name+","+unit+" (0000012345)","unit":unit,"qty":qty,"sum":total}]}
class WeeklyTest(unittest.TestCase):
    def test_arithmetic_mean_week_and_return_after_gap(self):
        ds=[inv("20.05.2026","A","1","Авокадо Хасс",2,1000),inv("24.05.2026","B","2","Авокадо Хаас Стандарт",3,1200),
            inv("25.05.2026","C","3","авокадо хасс 12-16*",2,940),inv("31.05.2026","D","4","Авокадо хасс, кг",3,1410),
            inv("03.06.2026","A","5","Киви",2,200),inv("09.06.2026","B","6","Авокадо Хасс",1,440)]
        index=build({"through":"2026-06-14","invoices":ds,"duplicateAudit":[]})
        self.assertEqual(index["points"][0]["value"],100)
        self.assertEqual(index["points"][1]["matches"][0]["oldPrice"],450)
        self.assertEqual(index["points"][1]["matches"][0]["newPrice"],470)
        self.assertEqual(index["points"][1]["value"],104.4)
        self.assertIsNone(index["points"][2]["value"])
        self.assertEqual(index["points"][3]["value"],97.8)
        self.assertEqual(index["points"][3]["matches"][0]["oldWeek"],"2026-05-25")
        self.assertFalse(index["points"][3]["matches"][0]["previousWeek"])
    def test_equal_product_weights_independent_of_purchase_volume(self):
        ds=[inv("20.05.2026","A","1","Авокадо Хасс",1,100),
            inv("20.05.2026","B","2","Киви",1,100),
            inv("25.05.2026","A","3","Авокадо Хасс",100,20000),
            inv("25.05.2026","B","4","Киви",1,50)]
        ix=build({"through":"2026-05-31","invoices":ds,"duplicateAudit":[]})
        self.assertEqual(ix["points"][1]["value"],125.0)
        self.assertEqual(ix["points"][1]["commonProducts"],2)
        self.assertEqual(ix["aggregation"],"equal_product_weight")
    def test_avocado_example_no_volume_weights(self):
        ds=[inv("13.11.2026","Парадис Экзотика","ПЭ-40572","Авокадо Хасс Стандарт",1.3,951.31),
            inv("18.11.2026","Айш Гарден","3335","Авокадо хасс",2.2,1540),
            inv("21.11.2026","Органик Стандарт","ОСУТ-022777","авокадо хасс 18*",5,2350)]
        a,_=totals(ds[1:])
        self.assertEqual(a[("авокадо хасс","кг")]["price"],585)
        self.assertEqual(a[("авокадо хасс","кг")]["observation_count"],2)
        # 700 and 470 are unchanged even if 2.2 kg becomes 220 kg.
        ds[1]["items"][0].update(qty=220,sum=154000)
        b,_=totals(ds[1:])
        self.assertEqual(a[("авокадо хасс","кг")]["price"],b[("авокадо хасс","кг")]["price"])
    def test_three_products_and_missing_monthly_product(self):
        ds=[inv("20.05.2026","A","1","Авокадо Хасс",1,500),
            inv("20.05.2026","A","2","Киви",1,200),
            inv("20.05.2026","B","3","Лимоны",1,300),
            inv("25.05.2026","A","4","Киви",100,22000),
            inv("25.05.2026","B","5","Лимоны",1,315),
            inv("22.06.2026","A","6","Киви",1,242),
            inv("22.06.2026","B","7","Лимоны",2,661.5),
            inv("22.06.2026","C","8","Авокадо Хасс",200,120000)]
        ix=build({"through":"2026-06-28","invoices":ds,"duplicateAudit":[]})
        self.assertEqual(ix["points"][1]["value"],107.5)
        self.assertEqual(ix["points"][1]["commonProducts"],2)
        self.assertIsNone(ix["points"][2]["value"])
        self.assertEqual(ix["points"][-1]["commonProducts"],3)
        self.assertEqual(ix["points"][-1]["change"],11.7)
        self.assertEqual(ix["points"][-1]["value"],120.0)
        hass=next(m for m in ix["points"][-1]["matches"] if m["name"]=="авокадо хасс")
        self.assertEqual(hass["oldWeek"],"2026-05-18")
        self.assertEqual(hass["oldPrice"],500)
        self.assertEqual(hass["newPrice"],600)
        self.assertFalse(hass["previousWeek"])
        self.assertEqual(ix["withinWeekAggregation"],"arithmetic_mean_unit_prices")
    def test_distinct_and_fresh(self):
        def p(n,u="кг"):return product(inv("20.05.2026","A","1",n,1,1,u)["items"][0])
        self.assertEqual(p("авокадо хасс 18*"),p("Авокадо Хасс"))
        self.assertNotEqual(p("Авокадо зеленое"),p("Авокадо Хасс"))
        self.assertNotEqual(p("Руккола 125 г","шт"),p("Руккола вес"))
        self.assertNotEqual(p("Огурцы Кураж"),p("Огурцы длиноплодные"))
        self.assertEqual(p("~5КГ СВЕКЛА СЕТКА"),("свекла сетка 5 кг","кг"))
        self.assertIsNone(p("Перец черный дробленный 500г","шт"))
        self.assertIsNone(p("2,5КГ ТОМАТЫ MUTTI ОЧИЩЕННЫЕ ЦЕЛЫЕ","шт"))
    def test_duplicates_and_cutoff(self):
        a=inv("20.05.2026","Интерфуд","ЦБ-1","Киви",2,200)
        b=inv("20.05.2026","Интерфуд","ИФЦБ-2","Киви",2,200)
        c=inv("20.05.2026","Айш Гарден","123","Киви",2,200)
        d=inv("20.05.2026","Айш Гарден","УТАГ000123","Киви",2,180,version=2)
        chosen,audit=deduplicate([a,b,c,d])
        self.assertEqual(len(chosen),2);self.assertEqual(len(audit),2)
        s={"schemaVersion":1,"invoiceErrors":0,"generatedAt":"2026-05-25T01:00:00Z","scanStart":"2026-05-20","invoices":[a,b,c,d,inv("25.05.2026","A","5","Киви",1,100)]}
        snap=freeze(s)
        self.assertEqual(snap["through"],"2026-05-24")
        self.assertEqual(len(snap["invoices"]),2)
        self.assertIs(freeze(s,snap),snap)
if __name__=="__main__":unittest.main()
