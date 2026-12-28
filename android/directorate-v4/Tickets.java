package dz.pilot;
import java.util.*;
public class Tickets{
 public static void main(String[] args){
 for(String[] row:new String[][]{{"الجمعية العامة الانتخابية","AGE"},{"الجمعية العامة العادية","AGO"},{"الجمعية العامة الاستثنائية","AGX"},{"AGEx","AGX"},{"AGE","AGE"}}){
 Set<String> ids=new HashSet<>();
 for(int i=0;i<1000;i++){
 String code=Receipt.ticket(row[0],ids);
 if(!code.matches(row[1]+"-[A-Z0-9]{3}")||!code.substring(4).matches(".*[A-Z].*")||!code.matches(".*[0-9].*")||!ids.add(code))throw new AssertionError(code);
 System.out.println(code);
 }
 }
 }
}
